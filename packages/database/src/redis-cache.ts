import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { CacheStore } from '@x-pulse/core';
import { Redis } from 'ioredis';

const RELEASE = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";
const RENEW = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";

export class RedisCache implements CacheStore {
  private readonly prefix: string;
  private readonly leaseMs: number;
  private readonly waitMs: number;

  constructor(private readonly redis: Redis, options: { prefix?: string; leaseMs?: number; waitMs?: number } = {}) {
    this.prefix = options.prefix ?? 'xpulse:';
    this.leaseMs = options.leaseMs ?? 30000;
    this.waitMs = options.waitMs ?? 5000;
    if (this.leaseMs < 150 || this.waitMs < 0) throw new RangeError('Invalid lock timeout');
  }

  async get<T>(key: string): Promise<T | null> {
    const value = await this.redis.get(`${this.prefix}cache:${key}`);
    return value === null ? null : JSON.parse(value) as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) throw new RangeError('Cache TTL must be positive');
    await this.redis.set(`${this.prefix}cache:${key}`, JSON.stringify(value), 'PX', Math.ceil(ttlSeconds * 1000));
  }

  async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const lockKey = `${this.prefix}lock:${key}`;
    const token = randomUUID();
    const deadline = Date.now() + this.waitMs;
    while (await this.redis.set(lockKey, token, 'PX', this.leaseMs, 'NX') !== 'OK') {
      if (Date.now() >= deadline) throw new Error('Timed out waiting for distributed lock');
      await delay(Math.min(50, Math.max(1, deadline - Date.now())));
    }
    let lostLease = false;
    let renewing: Promise<void> | undefined;
    const interval = setInterval(() => {
      if (renewing) return;
      renewing = this.redis.eval(RENEW, 1, lockKey, token, this.leaseMs)
        .then((result) => { if (result !== 1) lostLease = true; })
        .catch(() => { lostLease = true; })
        .finally(() => { renewing = undefined; });
    }, Math.floor(this.leaseMs / 3));
    interval.unref();
    try {
      const value = await fn();
      await renewing;
      if (await this.redis.eval(RENEW, 1, lockKey, token, this.leaseMs) !== 1) lostLease = true;
      if (lostLease) throw new Error('Distributed lock ownership was lost');
      return value;
    } finally {
      clearInterval(interval);
      await renewing;
      // A lock that expired or was replaced must never release its successor.
      await this.redis.eval(RELEASE, 1, lockKey, token);
    }
  }
}
