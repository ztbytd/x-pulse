import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { ScheduledPost } from '@x-pulse/core';
import { RETRY_DELAYS_MS, SchedulerService, type ScheduleQueue } from './service.js';

export interface SchedulerRunner extends ScheduleQueue {
  start(): Promise<void>;
  close(): Promise<void>;
}

export class MemoryScheduler implements SchedulerRunner {
  private readonly pending = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  private ticking = false;
  private pendingTick?: Promise<void>;
  private closing = false;
  private lastPoll = 0;
  constructor(private readonly service: SchedulerService, private readonly options: { intervalMs?: number; pollingIntervalMs?: number } = {}) { service.attachQueue(this); }
  async enqueue(row: ScheduledPost) { this.pending.set(row.id, Date.parse(row.nextAttemptAt ?? row.scheduledAt)); }
  async remove(id: string) { this.pending.delete(id); }
  async start() {
    if (this.timer) return;
    this.closing = false;
    await this.tick();
    if (this.closing) return;
    this.timer = setInterval(() => { void this.tick().catch(() => undefined); }, this.options.intervalMs ?? 1000);
    this.timer.unref();
  }
  async tick(): Promise<void> {
    if (this.ticking) return this.pendingTick;
    if (this.closing) return;
    this.ticking = true;
    this.pendingTick = (async () => {
      await this.service.reconcile();
      const now = this.service.now().getTime();
      for (const [id, at] of this.pending) {
        if (at > now) continue;
        this.pending.delete(id);
        await this.service.execute(id);
      }
      if (now - this.lastPoll >= (this.options.pollingIntervalMs ?? 15000)) {
        await this.service.pollKeywords(); this.lastPoll = now;
      }
    })();
    try { await this.pendingTick; } finally { this.ticking = false; this.pendingTick = undefined; }
  }
  async close() { this.closing = true; if (this.timer) clearInterval(this.timer); this.timer = undefined; await this.pendingTick?.catch(() => undefined); }
}

export class BullScheduler implements SchedulerRunner {
  readonly queue: Queue<{ id: string }>;
  private readonly connection: Redis;
  private workerConnection?: Redis;
  private worker?: Worker<{ id: string }>;
  private timer?: NodeJS.Timeout;
  private ticking = false;
  private pendingTick?: Promise<void>;
  private closing = false;
  private started = false;
  private readonly queueName: string;
  private readonly prefix: string;

  constructor(private readonly service: SchedulerService, private readonly options: {
    redisUrl: string; worker?: boolean; queueName?: string; prefix?: string;
    intervalMs?: number; concurrency?: number;
  }) {
    this.queueName = options.queueName ?? `xpulse-posts-${service.mode}`;
    this.prefix = options.prefix ?? 'xpulse-jobs';
    this.connection = new Redis(options.redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 3000 });
    this.connection.on('error', () => undefined);
    this.queue = new Queue(this.queueName, { connection: this.connection, prefix: this.prefix });
    this.queue.on('error', () => undefined);
    service.attachQueue(this);
  }
  async enqueue(row: ScheduledPost): Promise<void> {
    const jobId = `post-${row.id}`;
    const existing = await this.queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === 'completed' || state === 'failed') await existing.remove();
      else return;
    }
    await this.queue.add('publish', { id: row.id }, {
      jobId, delay: Math.max(0, Date.parse(row.nextAttemptAt ?? row.scheduledAt) - Date.now()),
      attempts: 4, backoff: { type: 'x-pulse-safe' }, removeOnComplete: true,
      removeOnFail: { age: 86400, count: 100 },
    });
  }
  async remove(id: string): Promise<void> { await (await this.queue.getJob(`post-${id}`))?.remove(); }
  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.closing = false;
    await this.queue.waitUntilReady();
    if (this.options.worker) {
      this.workerConnection = new Redis(this.options.redisUrl, { maxRetriesPerRequest: null, connectTimeout: 3000 });
      this.workerConnection.on('error', () => undefined);
      this.worker = new Worker(this.queueName, async job => { await this.service.execute(job.data.id); }, {
        connection: this.workerConnection, prefix: this.prefix,
        concurrency: this.options.concurrency ?? 4,
        settings: { backoffStrategy: attemptsMade => RETRY_DELAYS_MS[attemptsMade - 1] ?? -1 },
      });
      this.worker.on('error', () => undefined);
      await this.worker.waitUntilReady();
    }
    await this.tick();
    if (this.closing) return;
    this.timer = setInterval(() => { void this.tick().catch(() => undefined); }, this.options.intervalMs ?? 15000);
    this.timer.unref();
  }
  async tick(): Promise<void> {
    if (this.ticking) return this.pendingTick;
    if (this.closing) return;
    this.ticking = true;
    this.pendingTick = (async () => {
      await this.service.reconcile();
      if (this.options.worker) await this.service.pollKeywords();
    })();
    try { await this.pendingTick; } finally { this.ticking = false; this.pendingTick = undefined; }
  }
  async close(): Promise<void> {
    this.closing = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.pendingTick?.catch(() => undefined);
    await this.worker?.close();
    await this.queue.close();
    this.workerConnection?.disconnect();
    this.connection.disconnect();
    this.started = false;
  }
}
