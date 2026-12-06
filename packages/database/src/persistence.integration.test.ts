import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Redis } from 'ioredis';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PublishTask, Reservation, Snapshot } from '@x-pulse/core';
import { createDatabaseClient, PrismaClient, PrismaKeywords, PrismaLedger, PrismaSnapshots, PrismaTasks, RedisCache } from './index.js';

const databaseUrl = process.env.DATABASE_URL ?? 'postgresql://xpulse:xpulse_dev@127.0.0.1:15432/xpulse?schema=public';
const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:16379';
const namespace = `test:${randomUUID()}`;
const months = new Set([namespace]);
const prisma = createDatabaseClient(databaseUrl);
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 2000 });
const ledger = new PrismaLedger(prisma);
const ids: string[] = [];
const taskIds: string[] = [];
const keywordIds: string[] = [];

function reservation(amountMicros = 20, limitMicros = 100, month = namespace): Reservation {
  const id = `${namespace}:${randomUUID()}`;
  ids.push(id);
  months.add(month);
  return { id, month, amountMicros, limitMicros, kind: 'read', provider: 'integration-test', operationKey: namespace, createdAt: new Date().toISOString() };
}

beforeAll(async () => {
  await prisma.$connect();
  await redis.ping();
});

afterAll(async () => {
  try {
    // Cleanup names only this test created. Never flush Redis or reset a database.
    await prisma.apiUsageLog.deleteMany({ where: { month: { in: [...months] } } });
    await prisma.postSnapshot.deleteMany({ where: { sourceKey: namespace } });
    if (taskIds.length) await prisma.publishTask.deleteMany({ where: { id: { in: taskIds } } });
    if (keywordIds.length) await prisma.watchedKeyword.deleteMany({ where: { id: { in: keywordIds } } });
    const keys = await redis.keys(`${namespace}:*`);
    if (keys.length) await redis.del(...keys);
  } finally {
    await Promise.all([prisma.$disconnect(), redis.quit()]);
  }
});

describe('PostgreSQL durable storage', () => {
  it('atomically reserves a monthly budget across parallel clients', async () => {
    const otherClient = createDatabaseClient(databaseUrl);
    const otherLedger = new PrismaLedger(otherClient);
    try {
      const requests = Array.from({ length: 20 }, () => reservation());
      const accepted = await Promise.all(requests.map((request, i) => (i % 2 ? otherLedger : ledger).reserve(request)));
      expect(accepted.filter(Boolean)).toHaveLength(5);
      expect(await ledger.summary(namespace)).toMatchObject({ spentMicros: 0, reservedMicros: 100, requests: 5 });
      const approved = requests.filter((_, i) => accepted[i]);
      await ledger.settle(approved[0]!.id, { status: 'charged', costMicros: 10, itemsCount: 1, httpStatus: 200 });
      await ledger.settle(approved[0]!.id, { status: 'charged', costMicros: 10, itemsCount: 1, httpStatus: 200 });
      await expect(ledger.settle(approved[0]!.id, { status: 'released', costMicros: 0, itemsCount: 0 })).rejects.toThrow('different result');
      await ledger.settle(approved[1]!.id, { status: 'uncertain', costMicros: 0, itemsCount: 0 });
      await ledger.settle(approved[2]!.id, { status: 'released', costMicros: 0, itemsCount: 0 });
      expect(await otherLedger.summary(namespace)).toMatchObject({ spentMicros: 30, reservedMicros: 40, readMicros: 30 });
      expect(await ledger.reserve(reservation(31))).toBe(false);
      expect(await ledger.reserve(reservation(30))).toBe(true);
      expect(await ledger.reserve(reservation(0, 0))).toBe(true);
      expect((await ledger.records(namespace)).find((record) => record.id === approved[1]!.id)).toMatchObject({ status: 'uncertain', costMicros: 20 });
    } finally {
      await otherClient.$disconnect();
    }
  });

  it('rejects malformed costs without allocating budget', async () => {
    await expect(ledger.reserve(reservation(-1))).rejects.toThrow('nonnegative safe integer');
    await expect(ledger.reserve(reservation(0.5))).rejects.toThrow('nonnegative safe integer');
  });

  it('uses one accounting snapshot while a reservation is settled concurrently', async () => {
    const month = `${namespace}:snapshot`;
    const initial = reservation(50, 100, month);
    expect(await ledger.reserve(initial)).toBe(true);
    const schema = new URL(databaseUrl).searchParams.get('schema') ?? 'public';
    const observedClient = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl }, { schema }),
      log: [{ emit: 'event', level: 'query' }],
    });
    const statements: string[] = [];
    observedClient.$on('query', (event) => { statements.push(event.query); });
    try {
      const [accepted] = await Promise.all([
        new PrismaLedger(observedClient).reserve(reservation(50, 100, month)),
        ledger.settle(initial.id, { status: 'charged', costMicros: 50, itemsCount: 1 }),
      ]);
      expect(accepted).toBe(true);
      // Guard the statement boundary: settlement may happen before or after
      // this SELECT, but cannot appear in both the held and spent totals.
      const sums = statements.filter((sql) => /SUM\(/i.test(sql) && /api_usage_logs/.test(sql));
      expect(sums).toHaveLength(1);
      expect(sums[0]).toMatch(/GROUP BY/i);
      expect(await ledger.summary(month)).toMatchObject({ spentMicros: 50, reservedMicros: 50 });
    } finally {
      await observedClient.$disconnect();
    }
  });

  it('restores snapshots and publish task identity through a new client', async () => {
    const snapshot: Snapshot = { key: namespace, posts: [], cachedAt: new Date().toISOString() };
    await new PrismaSnapshots(prisma).save(snapshot);
    const task: PublishTask = {
      id: randomUUID(), mode: 'mock', idempotencyKey: namespace, requestHash: 'request-1', content: 'An integration test draft',
      replyContent: null, status: 'publishing', publishedTweetId: null, replyTweetId: null,
      estimatedCostMicros: 15000, errorMessage: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    taskIds.push(task.id);
    const tasks = new PrismaTasks(prisma);
    expect(await tasks.create(task)).toEqual(task);
    const updated = { ...task, status: 'published' as const, publishedTweetId: 'mock-published-id', updatedAt: new Date().toISOString() };
    await tasks.update(updated);
    const liveTask: PublishTask = { ...task, id: randomUUID(), mode: 'live', idempotencyKey: `${namespace}:live` };
    taskIds.push(liveTask.id);
    await tasks.create(liveTask);
    const second = createDatabaseClient(databaseUrl);
    try {
      expect(await new PrismaSnapshots(second).get(namespace)).toEqual(snapshot);
      expect(await new PrismaTasks(second).getByKey(namespace)).toEqual(updated);
      // A retry cannot reset a completed task or replace its request hash.
      expect(await new PrismaTasks(second).create({ ...task, id: randomUUID(), requestHash: 'different' })).toEqual(updated);
      const mockTasks = await new PrismaTasks(second).list('mock');
      const liveTasks = await new PrismaTasks(second).list('live');
      expect(mockTasks.some((item) => item.id === task.id)).toBe(true);
      expect(mockTasks.some((item) => item.id === liveTask.id)).toBe(false);
      expect(liveTasks.some((item) => item.id === liveTask.id)).toBe(true);
      expect(liveTasks.some((item) => item.id === task.id)).toBe(false);
    } finally {
      await second.$disconnect();
    }
  });

  it('registers duplicate keyword and language pairs only once', async () => {
    const keywords = new PrismaKeywords(prisma);
    const input = { keyword: namespace, minLikes: 100, lang: 'en', cronIntervalMin: 120, isActive: true };
    const first = await keywords.create(input);
    keywordIds.push(first.id);
    await expect(keywords.create(input)).rejects.toMatchObject({ code: 'KEYWORD_EXISTS', statusCode: 409 });
    expect(await keywords.delete(first.id)).toBe(true);
    expect(await keywords.delete(first.id)).toBe(false);
  });
});

describe('Redis cache and lock', () => {
  it('expires cached values and shares them across instances', async () => {
    const first = new RedisCache(redis, { prefix: `${namespace}:` });
    const second = new RedisCache(redis, { prefix: `${namespace}:` });
    await first.set('ttl', { value: 42 }, 0.1);
    expect(await second.get('ttl')).toEqual({ value: 42 });
    await delay(140);
    expect(await first.get('ttl')).toBeNull();
  });

  it('renews ownership during long work and serializes contenders', async () => {
    const cache = new RedisCache(redis, { prefix: `${namespace}:`, leaseMs: 180, waitMs: 2000 });
    const events: string[] = [];
    const first = cache.withLock('renew', async () => {
      events.push('first-enter');
      await delay(500);
      events.push('first-exit');
      return 1;
    });
    await delay(80);
    const second = cache.withLock('renew', async () => { events.push('second-enter'); return 2; });
    expect(await Promise.all([first, second])).toEqual([1, 2]);
    expect(events).toEqual(['first-enter', 'first-exit', 'second-enter']);
  });

  it('bounds lock waiting and releases after a callback throws', async () => {
    const cache = new RedisCache(redis, { prefix: `${namespace}:`, leaseMs: 1000, waitMs: 80 });
    const first = cache.withLock('wait', () => delay(250));
    await delay(20);
    await expect(cache.withLock('wait', async () => undefined)).rejects.toThrow('Timed out');
    await first;
    await expect(cache.withLock('throw', async () => { throw new Error('callback failed'); })).rejects.toThrow('callback failed');
    expect(await cache.withLock('throw', async () => 'released')).toBe('released');
  });
});
