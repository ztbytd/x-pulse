import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  BudgetGuard, DomainError, FeedService, MemoryCache, MemoryKeywords, MemoryLedger,
  MemoryScheduledPosts, MemorySnapshots, MemoryTasks, MockReadAdapter, MockWriteAdapter,
  PublishService, type Mode, type Post, type PublishTask, type WriteAdapter,
} from '@x-pulse/core';
import { MemoryScheduler, RETRY_DELAYS_MS, SchedulerService, type ScheduledPublisher } from './index.js';

function setup(options: { mode?: Mode; writer?: WriteAdapter; cap?: number; publisher?: ScheduledPublisher } = {}) {
  let current = Date.parse('2026-12-06T00:00:00Z');
  const now = () => new Date(current);
  const mode = options.mode ?? 'mock';
  const cache = new MemoryCache(); const store = new MemoryScheduledPosts(); const keywords = new MemoryKeywords(); const ledger = new MemoryLedger();
  const budget = new BudgetGuard(ledger, { monthlyLimitMicros: options.cap ?? 1_000_000, now });
  const reader = new MockReadAdapter({ now });
  const feed = new FeedService({ reader, cache, snapshots: new MemorySnapshots(), budget, cacheTtlSeconds: 900, now });
  const writer = options.writer ?? new MockWriteAdapter(); const tasks = new MemoryTasks();
  const publish = options.publisher ?? new PublishService({ writer, cache, tasks, budget, now });
  const service = new SchedulerService({ store, publish, feed, keywords, budget, cache, mode, now });
  const runner = new MemoryScheduler(service);
  const input = () => ({ content: 'A scheduled fixture', allowUrl: false, splitUrlToReply: false, idempotencyKey: randomUUID(), scheduledAt: new Date(current + 1000).toISOString() });
  return { service, runner, store, writer, tasks, cache, keywords, budget, feed, now, input, set: (time: string) => { current = Date.parse(time); }, advance: (ms: number) => { current += ms; } };
}
function published(status: PublishTask['status'] = 'published', errorMessage: string | null = null): PublishTask {
  const date = new Date().toISOString();
  return { id: randomUUID(), mode: 'mock', content: 'fixture', replyContent: null, idempotencyKey: 'fixture-key', requestHash: 'hash', status, publishedTweetId: status === 'published' ? 'posted-id' : null, replyTweetId: null, estimatedCostMicros: 0, errorMessage, createdAt: date, updatedAt: date };
}

describe('durable scheduling orchestration', () => {
  it('runs only when due and concurrent execution publishes once', async () => {
    const env = setup(); const send = vi.spyOn(env.writer, 'publish');
    const { scheduled } = await env.service.schedule(env.input());
    await env.runner.tick(); expect(send).not.toHaveBeenCalled();
    env.advance(1000);
    await Promise.all([env.service.execute(scheduled.id), env.service.execute(scheduled.id), env.runner.tick()]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await env.store.get(scheduled.id, 'mock')).toMatchObject({ status: 'completed', attempts: 1 });
    expect(await env.tasks.getByKey(`scheduled-${scheduled.id}`)).toMatchObject({ status: 'published' });
  });
  it('restores missing queue submissions and keeps schedule request identity', async () => {
    const env = setup(); const send = vi.spyOn(env.writer, 'publish');
    env.service.attachQueue({ enqueue: async () => { throw new Error('queue offline'); }, remove: async () => {} });
    const input = env.input();
    const saved = await env.service.schedule(input);
    expect(saved.queued).toBe(false);
    expect((await env.service.schedule(input)).scheduled.id).toBe(saved.scheduled.id);
    await expect(env.service.schedule({ ...input, content: 'different' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    const restored = new MemoryScheduler(env.service);
    env.advance(1000); await restored.tick();
    expect(send).toHaveBeenCalledTimes(1);
    expect((await env.service.list())[0]?.status).toBe('completed');
  });
  it('retains source media for preview without uploading or publishing source attachments', async () => {
    const env = setup(); const send = vi.spyOn(env.writer, 'publish');
    const source: Post = { id: '123', text: 'source', authorHandle: 'author', authorName: 'Author', lang: 'en', likes: 10, retweets: 2, replies: 1, views: 100, createdAt: env.now().toISOString(), url: 'https://x.com/author/status/123', mediaUrls: ['https://pbs.twimg.com/media/source.jpg'], media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/source.jpg' }, { type: 'video', url: 'https://video.twimg.com/source.mp4', previewUrl: 'https://pbs.twimg.com/video.jpg' }], isReply: false, isRetweet: false };
    const input = { ...env.input(), sourcePosts: [source] };
    const result = await env.service.schedule(input);
    source.text = 'later input mutation';
    expect((await env.service.getByKey(input.idempotencyKey))?.sourcePosts?.[0]?.text).toBe('source');
    expect(result.scheduled.mediaIds).toEqual([]);
    env.advance(1000); await env.runner.tick();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[1] ?? []).toEqual([]);
    expect((await env.service.getByKey(input.idempotencyKey))?.status).toBe('completed');
  });
  it('keeps idempotency lookups inside the scheduler mode', async () => {
    const env = setup(); const result = await env.service.schedule(env.input());
    const live = new SchedulerService({ store: env.store, publish: { publish: async () => published() }, feed: env.feed, keywords: env.keywords, budget: env.budget, cache: env.cache, mode: 'live', now: env.now });
    expect(await live.getByKey(result.scheduled.idempotencyKey)).toBeNull();
    expect((await env.service.getByKey(result.scheduled.idempotencyKey))?.id).toBe(result.scheduled.id);
  });
  it('rejects invalid time and URL fees before saving', async () => {
    const env = setup();
    await expect(env.service.schedule({ ...env.input(), scheduledAt: env.now().toISOString() })).rejects.toMatchObject({ code: 'INVALID_SCHEDULE_TIME' });
    await expect(env.service.schedule({ ...env.input(), scheduledAt: 'bad-time' })).rejects.toMatchObject({ code: 'INVALID_SCHEDULE_TIME' });
    await expect(env.service.schedule({ ...env.input(), content: 'See https://example.com' })).rejects.toMatchObject({ code: 'URL_CONFIRMATION_REQUIRED' });
    expect(await env.service.list()).toEqual([]);
  });
  it('cancels atomically and a late queue error cannot resurrect the job', async () => {
    const env = setup(); const send = vi.spyOn(env.writer, 'publish');
    const { scheduled } = await env.service.schedule(env.input());
    expect((await env.service.cancel(scheduled.id)).status).toBe('cancelled');
    expect(await env.store.update({ ...scheduled, error: 'QUEUE_UNAVAILABLE' }, 'scheduled')).toBe(false);
    env.advance(1000); await env.runner.tick();
    expect(send).not.toHaveBeenCalled();
    expect((await env.service.list())[0]?.status).toBe('cancelled');
    await expect(env.service.cancel(scheduled.id)).rejects.toMatchObject({ code: 'SCHEDULE_NOT_CANCELLABLE' });
  });
  it('does not retry an uncertain or partial upstream result', async () => {
    for (const status of ['uncertain', 'partial'] as const) {
      const call = vi.fn(async () => published(status, 'PUBLISH_OUTCOME_UNKNOWN'));
      const env = setup({ publisher: { publish: call } });
      const { scheduled } = await env.service.schedule(env.input());
      env.advance(1000); await env.runner.tick();
      env.advance(1_000_000); await env.runner.tick(); await env.service.execute(scheduled.id);
      expect(call).toHaveBeenCalledTimes(1);
      expect((await env.service.list())[0]?.status).toBe('uncertain');
    }
  });
  it('retries confirmed safe failures after 1, 5, 15 minutes, then terminates', async () => {
    const call = vi.fn(async () => published('failed', 'UPSTREAM_RETRY_SAFE'));
    const env = setup({ publisher: { publish: call, retrySafe: call } });
    const { scheduled } = await env.service.schedule(env.input());
    env.advance(1000);
    for (const delay of RETRY_DELAYS_MS) {
      const attempt = await env.service.execute(scheduled.id);
      expect(attempt?.status).toBe('scheduled');
      expect(Date.parse(attempt!.nextAttemptAt!) - env.now().getTime()).toBe(delay);
      env.advance(delay);
    }
    expect((await env.service.execute(scheduled.id))?.status).toBe('failed');
    env.advance(1_000_000); await env.service.execute(scheduled.id);
    expect(call).toHaveBeenCalledTimes(4);
  });
  it('blocks on budget without releasing reservations, then resumes after a raise', async () => {
    const send = vi.fn(async () => ({ id: 'published-id' }));
    const writer: WriteAdapter = { mode: 'live', textCostMicros: 15, urlCostMicros: 200, publish: send };
    const env = setup({ mode: 'live', writer, cap: 10 });
    const { scheduled } = await env.service.schedule(env.input());
    env.advance(1000); await env.runner.tick();
    expect((await env.store.get(scheduled.id, 'live'))?.status).toBe('blocked');
    expect(send).not.toHaveBeenCalled();
    env.budget.updateLimit(20); await env.runner.tick();
    expect((await env.store.get(scheduled.id, 'live'))?.status).toBe('completed');
    expect(send).toHaveBeenCalledTimes(1);
    expect((await env.budget.summary()).spentMicros).toBe(15);
  });
  it('captures media versions inside the creation guard and rejects changed intent', async () => {
    const env = setup(); const id = randomUUID(); let inside = false;
    const create = vi.spyOn(env.store, 'create').mockImplementation(async row => { expect(inside).toBe(true); return row; });
    const service = new SchedulerService({ store: env.store, publish: { publish: async () => published() }, feed: env.feed, keywords: env.keywords, budget: env.budget, cache: env.cache, mode: 'mock', now: env.now,
      withMediaAssets: async (_ids, save) => { inside = true; try { return await save([2]); } finally { inside = false; } },
    });
    await expect(service.schedule({ ...env.input(), mediaIds: [id], mediaVersions: [1] })).rejects.toMatchObject({ code: 'MEDIA_CHANGED' });
    expect(create).not.toHaveBeenCalled();
    const result = await service.schedule({ ...env.input(), mediaIds: [id], mediaVersions: [2] });
    expect(result.scheduled.mediaVersions).toEqual([2]);
  });
  it('waits for in-flight memory work before closing its runner', async () => {
    let entered!: () => void; let finish!: () => void;
    const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
    const finishedPromise = new Promise<void>(resolve => { finish = resolve; });
    const writer: WriteAdapter = { mode: 'mock', textCostMicros: 0, urlCostMicros: 0, publish: async () => { entered(); await finishedPromise; return { id: 'closing-post' }; } };
    const env = setup({ writer }); const { scheduled } = await env.service.schedule(env.input());
    env.advance(1000); const tick = env.runner.tick(); await enteredPromise;
    let closed = false; const closing = env.runner.close().then(() => { closed = true; });
    await Promise.resolve(); expect(closed).toBe(false);
    finish(); await tick; await closing;
    expect(closed).toBe(true); expect((await env.store.get(scheduled.id, 'mock'))?.status).toBe('completed');
  });
});

describe('watched keyword polling', () => {
  it('isolates keyword modes and merges concurrent polling', async () => {
    const env = setup(); const read = vi.spyOn(env.feed, 'getPosts');
    await env.keywords.create({ keyword: 'AI Agent', lang: '', minLikes: 100, cronIntervalMin: 15, isActive: true }, 'mock');
    await env.keywords.create({ keyword: 'AI Agent', lang: '', minLikes: 100, cronIntervalMin: 15, isActive: true }, 'live');
    await Promise.all([env.service.pollKeywords(), env.service.pollKeywords()]);
    expect(read).toHaveBeenCalledTimes(1);
    expect((await env.keywords.list('mock'))[0]?.lastFetchedAt).toBe(env.now().toISOString());
    expect((await env.keywords.list('live'))[0]?.lastFetchedAt).toBeNull();
    env.advance(14 * 60_000); await env.service.pollKeywords(); expect(read).toHaveBeenCalledTimes(1);
    env.advance(60_000); await env.service.pollKeywords(); expect(read).toHaveBeenCalledTimes(2);
  });
  it('doubles intervals at 70% and pauses paid reads at 100%', async () => {
    const env = setup({ mode: 'live', cap: 100 });
    const keyword = await env.keywords.create({ keyword: 'AI Agent', lang: '', minLikes: 100, cronIntervalMin: 15, isActive: true }, 'live');
    await env.keywords.markFetched(keyword.id, env.now().toISOString(), 'live');
    const reservation = await env.budget.reserve({ amountMicros: 75, kind: 'read', provider: 'test', operationKey: 'warning' });
    await env.budget.settle(reservation, { status: 'charged', costMicros: 75, itemsCount: 1 });
    const read = vi.spyOn(env.feed, 'getPosts');
    env.advance(15 * 60_000); await env.service.pollKeywords(); expect(read).not.toHaveBeenCalled();
    env.advance(15 * 60_000); await env.service.pollKeywords(); expect(read).toHaveBeenCalledTimes(1);
    env.budget.updateLimit(75); env.advance(60 * 60_000);
    expect(await env.service.pollKeywords()).toEqual({ fetched: 0, paused: true });
    expect(read).toHaveBeenCalledTimes(1);
  });
});
