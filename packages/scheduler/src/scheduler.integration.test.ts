import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Redis } from 'ioredis';
import { BudgetGuard, FeedService, MockReadAdapter, MockWriteAdapter, PublishService, type AutomationContentEngine, type Mode, type Post, type ReadAdapter, type WriteAdapter } from '@x-pulse/core';
import { createDatabaseClient, createPersistence, PrismaAutomationStore, PrismaKeywords, PrismaLedger, PrismaPreferences, PrismaScheduledPosts, PrismaSnapshots, PrismaTasks, RedisCache } from '@x-pulse/database';
import { AutomationService, BullScheduler, SchedulerService } from './index.js';

const databaseUrl = process.env.DATABASE_URL ?? 'postgresql://xpulse:xpulse_dev@127.0.0.1:15432/xpulse?schema=public';
const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:16379';
const schema = `xpulse_scheduler_test_${randomUUID().replaceAll('-', '')}`;
const prefix = `xpulse-scheduler-test-${randomUUID()}`;
const isolatedUrl = new URL(databaseUrl); isolatedUrl.searchParams.set('schema', schema);
const bootstrap = createDatabaseClient(databaseUrl);
const prisma = createDatabaseClient(isolatedUrl.toString());
const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 3000 });
const cache = new RedisCache(redis, { prefix: `${prefix}:cache:` });
const runners = new Set<BullScheduler>();
let initialized = false;

beforeAll(async () => {
  if (!/^xpulse_scheduler_test_[a-f0-9]{32}$/.test(schema)) throw new Error('Invalid isolated test schema');
  await bootstrap.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  initialized = true;
  const migrationRoot = new URL('../../database/prisma/migrations/', import.meta.url);
  const directories = (await readdir(migrationRoot, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  await bootstrap.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
    for (const directory of directories) {
      const sql = await readFile(new URL(`${directory}/migration.sql`, migrationRoot), 'utf8');
      for (const statement of sql.split(';').map(value => value.trim()).filter(Boolean)) await tx.$executeRawUnsafe(statement);
    }
  }, { timeout: 20000 });
  await prisma.$connect(); await redis.ping();
});
afterAll(async () => {
  for (const runner of runners) await runner.close().catch(() => undefined);
  await prisma.$disconnect();
  try {
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length) await redis.del(...keys);
    if (initialized) await bootstrap.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
  } finally { await Promise.all([bootstrap.$disconnect(), redis.quit()]); }
});

function setup(options: { mode?: Mode; worker?: boolean; writer?: WriteAdapter; reader?: ReadAdapter; cap?: number; queue?: string } = {}) {
  const mode = options.mode ?? 'mock'; const store = new PrismaScheduledPosts(prisma); const keywords = new PrismaKeywords(prisma);
  const ledger = new PrismaLedger(prisma); const budget = new BudgetGuard(ledger, { monthlyLimitMicros: options.cap ?? 1_000_000 });
  const feed = new FeedService({ reader: options.reader ?? new MockReadAdapter(), cache, budget, snapshots: new PrismaSnapshots(prisma), cacheTtlSeconds: 900 });
  const writer = options.writer ?? new MockWriteAdapter(); const tasks = new PrismaTasks(prisma);
  const publish = new PublishService({ writer, cache, tasks, budget });
  const service = new SchedulerService({ store, keywords, budget, feed, publish, cache, mode });
  const runner = new BullScheduler(service, { redisUrl, worker: options.worker ?? true, prefix, queueName: options.queue ?? `queue-${randomUUID()}`, intervalMs: 40 });
  runners.add(runner);
  const input = (after = 300) => ({ content: 'An isolated scheduled test', allowUrl: false, splitUrlToReply: false, idempotencyKey: randomUUID(), scheduledAt: new Date(Date.now() + after).toISOString() });
  return { store, keywords, ledger, budget, feed, writer, service, runner, input };
}
async function until<T>(read: () => Promise<T>, predicate: (value: T) => boolean, timeout = 5000): Promise<T> {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await read(); if (predicate(value)) return value;
    if (Date.now() > end) throw new Error('Timed out waiting for scheduled state');
    await delay(30);
  }
}

describe('BullMQ durable scheduling', () => {
  it('restores confirmed candidates and source photo/video previews after a separate database client starts', async () => {
    const env = setup({ worker: false });
    const send = vi.spyOn(env.writer, 'publish');
    const now = new Date();
    const day = new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);
    const sourcePost: Post = { id: 'durable-source', authorName: '开发者', authorHandle: 'developer', text: '更新了增量编译缓存，并给出了相同项目的对比结果。', createdAt: now.toISOString(), lang: 'zh', likes: 300, retweets: 10, replies: 4, views: 6000, url: 'https://x.com/developer/status/1234567890', mediaUrls: ['https://pbs.twimg.com/media/fixture.jpg'], media: [ { type: 'photo', url: 'https://pbs.twimg.com/media/fixture.jpg', altText: '编译耗时对比' }, { type: 'video', url: 'https://video.twimg.com/ext_tw_video/fixture.mp4', previewUrl: 'https://pbs.twimg.com/ext_tw_video_thumb/fixture.jpg' } ], isReply: false, isRetweet: false };
    const source = { id: 'hot-post', title: '开发工具更新', url: sourcePost.url, content: sourcePost.text, publishedAt: sourcePost.createdAt, xPost: sourcePost };
    const engine: AutomationContentEngine = { ensureReady: async () => {}, search: async () => [], hotPosts: async () => [source], generate: async () => ({ text: '开发工具的更新介绍再漂亮，还是得跑自己的项目。把冷启动、第二次编译的耗时一起记下来，缓存省了多少时间一眼就能看出来。', topic: '构建缓存', sourceIds: ['source-1'], skipReason: null }), review: async () => ({ approved: true, reasons: [] }) };
    const store = new PrismaAutomationStore(prisma);
    const automation = new AutomationService({ store, engine, publish: { publish: async () => { throw new Error('Review candidates must not publish directly'); } }, tasks: new PrismaTasks(prisma), cache, mode: 'mock', scheduler: env.service });
    const plan = await automation.savePlan({ name: 'Durable approval', keywords: ['开发'], prompt: '写一个具体观察', enabled: false, dailyCount: 1, timezone: 'UTC', startDate: day, endDate: day, scheduleMode: 'fixed', fixedTimes: ['12:00'], windowStart: '09:00', windowEnd: '22:00', intervalMinutes: 180, minIntervalMinutes: 60, language: 'zh-CN', maxWeightedLength: 280, allowLinks: false, hashtags: [], forbiddenWords: [], excludedKeywords: [], forbiddenTopics: [], runMode: 'review', recency: 'day', useXHotPosts: true, hotPostWindowHours: 24, hotPostMinLikes: 100, hotPostMinViews: 1000 });
    const [draft] = await automation.generateDay(plan.id, day);
    expect(draft?.status).toBe('draft');
    expect((await env.service.list()).some(row => row.idempotencyKey === `auto-approved-${draft!.id}`)).toBe(false);
    const approved = await automation.approveRun(draft!.id);
    expect(approved.run.status).toBe('queued');
    const otherClient = createDatabaseClient(isolatedUrl.toString(), { maxConnections: 1 });
    try {
      const restoredRun = await new PrismaAutomationStore(otherClient).getRun(draft!.id, 'mock');
      const restoredSchedule = await new PrismaScheduledPosts(otherClient).get(approved.scheduled.id, 'mock');
      expect(restoredRun).toMatchObject({ status: 'queued', queuedScheduleId: approved.scheduled.id, confirmedAt: expect.any(String) });
      expect(restoredSchedule?.sourcePosts).toEqual([sourcePost]);
      expect(restoredSchedule?.mediaIds).toEqual([]);
      expect(await new PrismaScheduledPosts(otherClient).get(approved.scheduled.id, 'live')).toBeNull();
      await automation.archivePlan(plan.id);
      expect((await new PrismaScheduledPosts(otherClient).get(approved.scheduled.id, 'mock'))?.status).toBe('scheduled');
      expect(send).not.toHaveBeenCalled();
      await env.service.cancel(approved.scheduled.id);
    } finally { await otherClient.$disconnect(); await env.runner.close(); runners.delete(env.runner); }
  });
  it('delays jobs, executes once and preserves the completed record', async () => {
    const env = setup(); let sentAt = 0;
    const send = vi.spyOn(env.writer, 'publish').mockImplementation(async () => { sentAt = Date.now(); return { id: `delayed-${randomUUID()}` }; });
    const { scheduled } = await env.service.schedule(env.input(400));
    await env.runner.start();
    const result = await until(() => env.store.get(scheduled.id, 'mock'), row => row?.status === 'completed');
    expect(result?.attempts).toBe(1); expect(result?.publishedTaskId).toBeTruthy(); expect(send).toHaveBeenCalledTimes(1);
    expect(sentAt).toBeGreaterThanOrEqual(Date.parse(scheduled.scheduledAt));
    await env.service.execute(scheduled.id); expect(send).toHaveBeenCalledTimes(1);
    await env.runner.close(); runners.delete(env.runner);
  });
  it('recovers a durable row after queue submission failure and a new worker starts', async () => {
    const env = setup({ worker: false }); const send = vi.spyOn(env.writer, 'publish');
    env.service.attachQueue({ enqueue: async () => { throw new Error('queue unavailable'); }, remove: async () => {} });
    const { scheduled, queued } = await env.service.schedule(env.input(100)); expect(queued).toBe(false);
    await env.runner.close(); runners.delete(env.runner);
    const restarted = setup({ writer: env.writer });
    await restarted.runner.start();
    expect((await until(() => restarted.store.get(scheduled.id, 'mock'), row => row?.status === 'completed'))?.publishedTaskId).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
    await restarted.runner.close(); runners.delete(restarted.runner);
  });
  it('cancels delayed work and arbitrates claim versus cancellation atomically', async () => {
    const env = setup(); const send = vi.spyOn(env.writer, 'publish');
    const first = await env.service.schedule(env.input(300));
    await env.service.cancel(first.scheduled.id); await env.runner.start();
    await delay(400); expect(send).not.toHaveBeenCalled();
    await env.runner.close(); runners.delete(env.runner);
    const second = await env.service.schedule(env.input(100)); await delay(110);
    const results = await Promise.all([env.store.claim(second.scheduled.id, 'mock', new Date().toISOString()), env.store.cancel(second.scheduled.id, 'mock', new Date().toISOString())]);
    expect(results.filter(Boolean)).toHaveLength(1);
    if (results[0]) { await env.store.update({ ...results[0], status: 'cancelled' }, 'running'); }
  });
  it('never re-sends an uncertain task through a restarted worker', async () => {
    const writer = new MockWriteAdapter(); const send = vi.spyOn(writer, 'publish').mockRejectedValue(new Error('lost response'));
    const env = setup({ writer });
    const { scheduled } = await env.service.schedule(env.input(100)); await env.runner.start();
    await until(() => env.store.get(scheduled.id, 'mock'), row => row?.status === 'uncertain');
    await env.runner.close(); runners.delete(env.runner);
    const row = (await env.store.get(scheduled.id, 'mock'))!;
    const tasks = new PrismaTasks(prisma);
    const task = (await tasks.getByKey(`scheduled-${scheduled.id}`))!;
    // This durable state models a process dying after an upstream send but
    // before it could record whether that send succeeded.
    await tasks.update({ ...task, status: 'publishing' });
    await env.store.update({ ...row, status: 'running' });
    const restarted = setup({ writer }); await restarted.runner.start();
    await until(() => restarted.store.get(scheduled.id, 'mock'), value => value?.status === 'uncertain');
    expect(send).toHaveBeenCalledTimes(1);
    await restarted.runner.close(); runners.delete(restarted.runner);
  });
  it('uses persisted preference caps even when a worker passes a stale limit', async () => {
    const preferences = new PrismaPreferences(prisma);
    const defaults = { cacheTtlSeconds: 900, monthlyBudgetUsd: 10, defaultWoeid: 1 };
    await preferences.update('live', { monthlyBudgetUsd: 0.00002 }, defaults);
    const ledger = new PrismaLedger(prisma); const month = `budget-${randomUUID()}`;
    const reservation = (amountMicros: number) => ({ id: randomUUID(), month, amountMicros, limitMicros: 1_000_000, mode: 'live' as const, kind: 'read' as const, provider: 'test', operationKey: 'stale-worker-cap', createdAt: new Date().toISOString() });
    expect(await ledger.reserve(reservation(10))).toBe(true);
    await preferences.update('live', { monthlyBudgetUsd: 0.000005 }, defaults);
    expect(await ledger.reserve(reservation(1))).toBe(false);
    expect((await ledger.summary(month)).reservedMicros).toBe(10);
    await preferences.update('live', { monthlyBudgetUsd: 0.00002 }, defaults);
    expect(await ledger.reserve(reservation(10))).toBe(true);
  });
  it('holds an over-budget BullMQ job, then resumes after a budget increase', async () => {
    const send = vi.fn(async () => ({ id: 'budget-resumed-post' }));
    const writer: WriteAdapter = { mode: 'live', textCostMicros: 15, urlCostMicros: 200, publish: send };
    const env = setup({ mode: 'live', writer, cap: 10 });
    const { scheduled } = await env.service.schedule(env.input(100)); await env.runner.start();
    await until(() => env.store.get(scheduled.id, 'live'), row => row?.status === 'blocked');
    expect(send).not.toHaveBeenCalled();
    env.budget.updateLimit(20);
    await until(() => env.store.get(scheduled.id, 'live'), row => row?.status === 'completed');
    expect(send).toHaveBeenCalledTimes(1);
    await env.runner.close(); runners.delete(env.runner);
  });
  it('keeps keyword edits and fetched timestamps isolated by mode', async () => {
    const keywords = new PrismaKeywords(prisma);
    const input = { keyword: randomUUID(), lang: '', minLikes: 100, cronIntervalMin: 15, isActive: true };
    const mock = await keywords.create(input, 'mock'); const live = await keywords.create(input, 'live');
    expect(await keywords.update(mock.id, { keyword: 'changed' }, 'live')).toBeNull();
    expect(await keywords.delete(mock.id, 'live')).toBe(false);
    await keywords.markFetched(mock.id, new Date().toISOString(), 'mock');
    expect((await keywords.list('mock')).find(row => row.id === mock.id)?.lastFetchedAt).toBeTruthy();
    expect((await keywords.list('live')).find(row => row.id === live.id)?.lastFetchedAt).toBeNull();
  });
  it('serializes keyword polling across workers and charges one provider read', async () => {
    const keywords = new PrismaKeywords(prisma);
    for (const row of await keywords.list('live')) await keywords.update(row.id, { isActive: false }, 'live');
    await keywords.create({ keyword: randomUUID(), lang: '', minLikes: 100, cronIntervalMin: 15, isActive: true }, 'live');
    const search = vi.fn(async () => ({ posts: [], costMicros: 1 }));
    const reader: ReadAdapter = { mode: 'live', maxReadCostMicros: 1, trendsCostMicros: 0, search, trends: async () => ({ trends: [], costMicros: 0 }) };
    const first = setup({ mode: 'live', reader }); const second = setup({ mode: 'live', reader });
    const firstRead = vi.spyOn(first.feed, 'getPosts'); const secondRead = vi.spyOn(second.feed, 'getPosts');
    const before = (await first.budget.summary()).spentMicros;
    await Promise.all([first.service.pollKeywords(), second.service.pollKeywords()]);
    expect(firstRead.mock.calls.length + secondRead.mock.calls.length).toBe(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect((await first.budget.summary()).spentMicros - before).toBe(1);
    await first.runner.close(); runners.delete(first.runner); await second.runner.close(); runners.delete(second.runner);
  });
  it('releases only proven unattempted steps of an uncertain reservation', async () => {
    const ledger = new PrismaLedger(prisma); const month = `exposure-${randomUUID()}`; const id = randomUUID();
    const input = { id, month, amountMicros: 100, limitMicros: 100, kind: 'write' as const, provider: 'test', operationKey: 'partial-media', createdAt: new Date().toISOString() };
    expect(await ledger.reserve(input)).toBe(true);
    await ledger.settle(id, { status: 'uncertain', costMicros: 10, unusedMicros: 80, itemsCount: 0 });
    await ledger.settle(id, { status: 'uncertain', costMicros: 10, unusedMicros: 80, itemsCount: 0 });
    expect(await ledger.summary(month)).toMatchObject({ spentMicros: 20, reservedMicros: 0 });
    expect((await ledger.records(month))[0]).toMatchObject({ reservedMicros: 100, costMicros: 20 });
    await expect(ledger.settle(id, { status: 'uncertain', costMicros: 21, unusedMicros: 80, itemsCount: 0 })).rejects.toThrow('reserved maximum');
    await expect(ledger.settle(id, { status: 'uncertain', costMicros: 0, unusedMicros: 101, itemsCount: 0 })).rejects.toThrow('Unused cost');
    expect(await ledger.reserve({ ...input, id: randomUUID(), amountMicros: 80 })).toBe(true);
  });
  it('protects referenced media across drafts, schedules and publish records older than the task list page', async () => {
    const storage = createPersistence({ databaseUrl: isolatedUrl.toString(), redisUrl, cachePrefix: `${prefix}:references:` });
    const mediaId = randomUUID();
    try {
      expect(await storage.isMediaReferenced('mock', mediaId)).toBe(false);
      const draft = await storage.drafts.create('mock', { content: 'Media draft', allowUrl: false, splitUrlToReply: false, mediaIds: [mediaId] });
      expect(await storage.isMediaReferenced('mock', mediaId)).toBe(true);
      expect(await storage.isMediaReferenced('live', mediaId)).toBe(false);
      await storage.drafts.delete('mock', draft.id);
      const env = setup();
      const service = new SchedulerService({ store: storage.scheduled, publish: { publish: async () => { throw new Error('not due'); } }, feed: env.feed, keywords: env.keywords, budget: env.budget, cache, mode: 'mock', withMediaAssets: async (_ids, save) => save([1]) });
      const { scheduled } = await service.schedule({ ...env.input(86_400_000), mediaIds: [mediaId], mediaVersions: [1] });
      expect(await storage.isMediaReferenced('mock', mediaId)).toBe(true);
      await service.cancel(scheduled.id);
      expect(await storage.isMediaReferenced('mock', mediaId)).toBe(false);
      const old = new Date('2000-01-01T00:00:00Z').toISOString(); const id = randomUUID();
      await storage.tasks.create({ id, mode: 'mock', idempotencyKey: randomUUID(), requestHash: 'reference-hash', content: 'Old published image', replyContent: null, mediaIds: [mediaId], status: 'published', publishedTweetId: 'old-post', replyTweetId: null, estimatedCostMicros: 0, errorMessage: null, createdAt: old, updatedAt: old });
      await prisma.publishTask.createMany({ data: Array.from({ length: 101 }, () => ({ id: randomUUID(), mode: 'mock', idempotencyKey: randomUUID(), requestHash: 'newer-record', content: 'Newer fixture', status: 'published', publishedTweetId: 'newer', estimatedCostMicros: 0n, createdAt: new Date(), updatedAt: new Date() })) });
      expect((await storage.tasks.list('mock')).some(task => task.id === id)).toBe(false);
      expect(await storage.isMediaReferenced('mock', mediaId)).toBe(true);
      await prisma.publishTask.delete({ where: { id } });
      expect(await storage.isMediaReferenced('mock', mediaId)).toBe(false);
      await env.runner.close(); runners.delete(env.runner);
    } finally { await storage.close(); }
  });
});
