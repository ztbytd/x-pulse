import { describe, expect, it, vi } from 'vitest';
import { BudgetGuard, DomainError, FeedService, MemoryCache, MemoryLedger, MemorySnapshots, MemoryTasks, MockReadAdapter, PublishService, feedCacheKey, preparePublish, type FeedQuery, type Post, type PublishInput, type ReadAdapter, type WriteAdapter } from './index.js';

const now = () => new Date('2026-12-06T06:00:00.000Z');
const query: FeedQuery = { source: 'global', limit: 20, minLikes: 0, sortBy: 'score', excludeReplies: true, excludeRetweets: true, windowHours: 24, woeid: 1, forceRefresh: false };
const input: PublishInput = { content: 'A useful implementation note', idempotencyKey: 'test-publish-0001', allowUrl: false, splitUrlToReply: false };
function post(id: string, changes: Partial<Post> = {}): Post {
  return { id, text: 'Synthetic post', authorHandle: 'example', authorName: 'Example', lang: 'en', likes: 1000, retweets: 100, replies: 10, views: 5000, createdAt: '2026-12-06T04:00:00.000Z', url: 'https://example.com', mediaUrls: [], isReply: false, isRetweet: false, ...changes };
}
function feedFixture(limit = 100_000, reader?: ReadAdapter) {
  const ledger = new MemoryLedger();
  const budget = new BudgetGuard(ledger, { monthlyLimitMicros: limit, now });
  const cache = new MemoryCache();
  const snapshots = new MemorySnapshots();
  const adapter: ReadAdapter = reader ?? { mode: 'live', maxReadCostMicros: 3000, trendsCostMicros: 1000, search: vi.fn(async () => ({ posts: [post('one')], costMicros: 3000 })), trends: vi.fn(async () => ({ trends: [{ name: 'AI', query: 'AI' }], costMicros: 1000 })) };
  const feed = new FeedService({ reader: adapter, cache, snapshots, budget, cacheTtlSeconds: 900, now });
  return { feed, ledger, budget, reader: adapter, cache, snapshots };
}
function publishFixture(limit = 1_000_000, writer?: WriteAdapter, cache = new MemoryCache(), tasks = new MemoryTasks()) {
  const ledger = new MemoryLedger();
  const budget = new BudgetGuard(ledger, { monthlyLimitMicros: limit, now });
  const adapter: WriteAdapter = writer ?? { mode: 'live', textCostMicros: 15000, urlCostMicros: 200000, publish: vi.fn(async () => ({ id: 'published-main' })) };
  return { publish: new PublishService({ writer: adapter, tasks, cache, budget, now }), writer: adapter, budget, ledger, tasks, cache };
}

describe('BudgetGuard', () => {
  it('atomically reserves concurrent calls without spending the same balance twice', async () => {
    const ledger = new MemoryLedger();
    const budget = new BudgetGuard(ledger, { monthlyLimitMicros: 100_000, now });
    const results = await Promise.allSettled(Array.from({ length: 30 }, (_, i) => budget.reserve({ amountMicros: 10000, kind: 'read', provider: 'test', operationKey: `${i}` })));
    const accepted = results.filter((result) => result.status === 'fulfilled');
    expect(accepted).toHaveLength(10);
    expect(await budget.summary()).toMatchObject({ spentMicros: 0, reservedMicros: 100_000, requests: 10 });
    const id = accepted[0]!.value;
    await budget.settle(id, { status: 'uncertain', costMicros: 0, itemsCount: 0 });
    expect(await budget.summary()).toMatchObject({ spentMicros: 10000, reservedMicros: 90000 });
    await expect(budget.reserve({ amountMicros: 1, kind: 'write', provider: 'test', operationKey: 'extra' })).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED', statusCode: 503 });
  });

  it('releases unused reservations and keeps the settlement idempotent', async () => {
    const { budget } = feedFixture(10000);
    const id = await budget.reserve({ amountMicros: 10000, kind: 'read', provider: 'test', operationKey: 'release' });
    await budget.settle(id, { status: 'released', costMicros: 0, itemsCount: 0 });
    await budget.settle(id, { status: 'released', costMicros: 0, itemsCount: 0 });
    expect(await budget.summary()).toMatchObject({ spentMicros: 0, reservedMicros: 0 });
    await expect(budget.settle(id, { status: 'charged', costMicros: 5000, itemsCount: 1 })).rejects.toMatchObject({ code: 'SETTLEMENT_CONFLICT' });
  });

  it('keeps the reservation when settlement exceeds the reserved maximum', async () => {
    const { budget } = feedFixture(10000);
    const id = await budget.reserve({ amountMicros: 5000, kind: 'read', provider: 'test', operationKey: 'bounded-cost' });
    await expect(budget.settle(id, { status: 'charged', costMicros: 5001, itemsCount: 1 })).rejects.toMatchObject({ code: 'INVALID_SETTLEMENT' });
    expect(await budget.summary()).toMatchObject({ reservedMicros: 5000, spentMicros: 0 });
  });

  it('rejects negative, fractional and unsafe amounts and isolates months', async () => {
    const { budget } = feedFixture(10000);
    for (const amountMicros of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(budget.reserve({ amountMicros, kind: 'read', provider: 'test', operationKey: 'invalid' })).rejects.toMatchObject({ code: 'INVALID_AMOUNT' });
    }
    await budget.reserve({ amountMicros: 10000, kind: 'read', provider: 'test', operationKey: 'december' });
    expect(await budget.summary('2027-01')).toMatchObject({ reservedMicros: 0, spentMicros: 0 });
    await expect(budget.summary('2026-13')).rejects.toMatchObject({ code: 'INVALID_MONTH' });
  });
});

describe('FeedService', () => {
  it('charges one read then returns a free cache hit', async () => {
    const { feed, reader, budget } = feedFixture();
    const first = await feed.getPosts(query);
    const second = await feed.getPosts(query);
    expect(first.meta).toMatchObject({ fromCache: false, estimatedCostUsd: 0.003, mode: 'live' });
    expect(second.meta).toMatchObject({ fromCache: true, stale: false, estimatedCostUsd: 0 });
    expect(reader.search).toHaveBeenCalledTimes(1);
    expect(await budget.summary()).toMatchObject({ spentMicros: 3000, reservedMicros: 0, requests: 1, cacheHits: 1 });
  });

  it('coalesces concurrent reads and concurrent forced refreshes with a fixed clock', async () => {
    const { feed, reader } = feedFixture();
    await Promise.all(Array.from({ length: 12 }, () => feed.getPosts(query)));
    expect(reader.search).toHaveBeenCalledTimes(1);
    await Promise.all(Array.from({ length: 12 }, () => feed.getPosts({ ...query, forceRefresh: true })));
    expect(reader.search).toHaveBeenCalledTimes(2);
    await feed.getPosts({ ...query, forceRefresh: true });
    expect(reader.search).toHaveBeenCalledTimes(3);
  });

  it('filters dates, language, likes and repost types before scoring and deduplicates IDs', async () => {
    const adapter = { mode: 'mock' as const, maxReadCostMicros: 0, trendsCostMicros: 0, trends: vi.fn(), search: vi.fn(async () => ({ costMicros: 0, posts: [
      post('low', { likes: 499 }), post('reply', { isReply: true }), post('retweet', { isRetweet: true }),
      post('old', { createdAt: '2026-12-04T06:00:00Z' }), post('future', { createdAt: '2026-12-07T06:00:00Z' }),
      post('chinese', { lang: 'zh' }), post('invalid-date', { createdAt: 'invalid' }),
      post('liked', { likes: 2000 }), post('shared', { likes: 1000, retweets: 1000 }), post('shared', { likes: 999999 }),
    ] })) };
    const { feed } = feedFixture(0, adapter);
    const result = await feed.getPosts({ ...query, lang: 'en', minLikes: 500 });
    expect(result.posts.map((item) => item.id)).toEqual(['shared', 'liked']);
    expect(result.posts[0]!.hotScore).toBe(3528);
    const likes = await feed.getPosts({ ...query, lang: 'en', minLikes: 500, sortBy: 'likes' });
    expect(likes.posts.map((item) => item.id)).toEqual(['liked', 'shared']);
  });

  it('includes every query dimension and mode in keys without lowercasing search syntax', () => {
    const base = feedCacheKey(query, 'mock');
    const variants: Partial<FeedQuery>[] = [{ source: 'keyword', q: 'AI OR robots' }, { limit: 10 }, { lang: 'zh' }, { minLikes: 100 }, { sortBy: 'views' }, { excludeReplies: false }, { excludeRetweets: false }, { windowHours: 168 }, { woeid: 23424977 }];
    for (const variant of variants) expect(feedCacheKey({ ...query, ...variant }, 'mock')).not.toBe(base);
    expect(feedCacheKey(query, 'live')).not.toBe(base);
    expect(feedCacheKey({ ...query, q: 'AI OR robots' }, 'mock')).not.toBe(feedCacheKey({ ...query, q: 'ai or robots' }, 'mock'));
    expect(feedCacheKey({ ...query, forceRefresh: true }, 'mock')).toBe(base);
  });

  it('returns a saved snapshot when budget is exhausted without another upstream call', async () => {
    const { feed, reader, budget } = feedFixture(3000);
    await feed.getPosts(query);
    const stale = await feed.getPosts({ ...query, forceRefresh: true });
    expect(stale.meta).toMatchObject({ stale: true, fromCache: true, reason: 'BUDGET_EXCEEDED' });
    expect(reader.search).toHaveBeenCalledTimes(1);
    expect(await budget.summary()).toMatchObject({ spentMicros: 3000, reservedMicros: 0 });
  });

  it('conservatively accounts for failed upstream reads and falls back to the snapshot', async () => {
    const { feed, reader, budget } = feedFixture();
    await feed.getPosts(query);
    vi.mocked(reader.search).mockRejectedValueOnce(new Error('timed out'));
    const stale = await feed.getPosts({ ...query, forceRefresh: true });
    expect(stale.meta).toMatchObject({ stale: true, reason: 'UPSTREAM_UNAVAILABLE', estimatedCostUsd: 0.003 });
    expect(await budget.summary()).toMatchObject({ spentMicros: 6000, reservedMicros: 0 });
    expect((await budget.records()).filter((entry) => entry.status === 'uncertain')).toHaveLength(1);
  });

  it('shares a failed forced refresh across concurrent waiters and labels the cached fallback stale', async () => {
    const { feed, reader, budget } = feedFixture();
    await feed.getPosts(query);
    vi.mocked(reader.search).mockRejectedValue(new Error('provider timeout'));
    const results = await Promise.all(Array.from({ length: 10 }, () => feed.getPosts({ ...query, forceRefresh: true })));
    expect(results.every((result) => result.meta.stale)).toBe(true);
    expect(results.reduce((sum, result) => sum + result.meta.estimatedCostUsd, 0)).toBe(0.003);
    expect((await feed.getPosts(query)).meta.stale).toBe(true);
    expect((await feed.getPosts({ ...query, forceRefresh: true })).meta.estimatedCostUsd).toBe(0);
    expect(reader.search).toHaveBeenCalledTimes(2);
    expect(await budget.summary()).toMatchObject({ spentMicros: 6000 });
  });

  it('negative-caches an initial paid read failure across concurrent and forced requests without storing provider secrets', async () => {
    vi.useFakeTimers();
    try {
      const { feed, reader, budget, cache } = feedFixture();
      vi.mocked(reader.search).mockRejectedValue(new DomainError('UPSTREAM_REJECTED', 502, 'secret-provider-credential'));
      const results = await Promise.allSettled(Array.from({ length: 12 }, () => feed.getPosts({ ...query, forceRefresh: true })));
      expect(results.every((result) => result.status === 'rejected' && result.reason.code === 'UPSTREAM_REJECTED' && result.reason.statusCode === 502)).toBe(true);
      expect(results.every((result) => result.status === 'rejected' && !result.reason.message.includes('secret-provider-credential'))).toBe(true);
      expect(await cache.get(`${feedCacheKey(query, 'live')}:failure`)).toEqual({ code: 'UPSTREAM_REJECTED', statusCode: 502 });
      expect(reader.search).toHaveBeenCalledTimes(1);
      expect(await budget.summary()).toMatchObject({ spentMicros: 3000, requests: 1 });
      vi.advanceTimersByTime(14000);
      await expect(feed.getPosts({ ...query, forceRefresh: true })).rejects.toMatchObject({ code: 'UPSTREAM_REJECTED' });
      expect(reader.search).toHaveBeenCalledTimes(1);
      // Reusing the negative cache must not prolong the original cooldown.
      vi.advanceTimersByTime(1001);
      await expect(feed.getPosts({ ...query, forceRefresh: true })).rejects.toMatchObject({ code: 'UPSTREAM_REJECTED' });
      expect(reader.search).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });

  it('fails clearly without a snapshot and supports zero-cost mock mode under a zero budget', async () => {
    const { feed, reader, cache } = feedFixture(0);
    await expect(feed.getPosts(query)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    expect(await cache.get(`${feedCacheKey(query, 'live')}:failure`)).toEqual({ code: 'BUDGET_EXCEEDED', statusCode: 503 });
    expect(reader.search).not.toHaveBeenCalled();
    const mock = feedFixture(0, new MockReadAdapter({ now }));
    expect((await mock.feed.getPosts(query)).posts).toHaveLength(20);
    expect(await mock.budget.summary()).toMatchObject({ spentMicros: 0 });
  });

  it('caches regional trends and falls back after a refresh failure', async () => {
    const { feed, reader } = feedFixture();
    expect((await feed.getTrends(1)).meta.fromCache).toBe(false);
    expect((await feed.getTrends(1)).meta.fromCache).toBe(true);
    expect(reader.trends).toHaveBeenCalledTimes(1);
    vi.mocked(reader.trends).mockRejectedValueOnce(new Error('429'));
    expect((await feed.getTrends(1, true)).meta).toMatchObject({ stale: true, reason: 'UPSTREAM_UNAVAILABLE' });
    await feed.getTrends(23424977);
    expect(reader.trends).toHaveBeenLastCalledWith(23424977);
  });

  it('negative-caches a paid trends failure without history even under forced concurrent refreshes', async () => {
    const { feed, reader, budget, cache } = feedFixture();
    vi.mocked(reader.trends).mockRejectedValue(new Error('secret-provider-response'));
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => feed.getTrends(1, true)));
    expect(results.every((result) => result.status === 'rejected' && result.reason.code === 'UPSTREAM_UNAVAILABLE' && !result.reason.message.includes('secret-provider-response'))).toBe(true);
    await expect(feed.getTrends(1, true)).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
    expect(reader.trends).toHaveBeenCalledTimes(1);
    expect(await cache.get('trends:live:1:failure')).toEqual({ code: 'UPSTREAM_UNAVAILABLE', statusCode: 503 });
    expect(await budget.summary()).toMatchObject({ spentMicros: 1000, reservedMicros: 0, requests: 1 });
  });

  it('shares a failed paid trends refresh with expired cache and history while only charging the attempt', async () => {
    vi.useFakeTimers();
    try {
      const { feed, reader, budget } = feedFixture();
      await feed.getTrends(1);
      vi.advanceTimersByTime(30 * 60 * 1000 + 1);
      vi.mocked(reader.trends).mockRejectedValue(new Error('provider timeout'));
      const results = await Promise.all(Array.from({ length: 12 }, () => feed.getTrends(1, true)));
      expect(results.every((result) => result.meta.stale && result.meta.reason === 'UPSTREAM_UNAVAILABLE')).toBe(true);
      expect(results.reduce((sum, result) => sum + result.meta.estimatedCostUsd, 0)).toBe(0.001);
      expect((await feed.getTrends(1, true)).meta).toMatchObject({ stale: true, estimatedCostUsd: 0 });
      expect(reader.trends).toHaveBeenCalledTimes(2);
      expect(await budget.summary()).toMatchObject({ spentMicros: 2000, reservedMicros: 0 });
      vi.advanceTimersByTime(15001);
      vi.mocked(reader.trends).mockResolvedValue({ trends: [{ name: 'Recovered', query: 'Recovered' }], costMicros: 1000 });
      expect((await feed.getTrends(1, true)).meta).toMatchObject({ stale: false, fromCache: false, estimatedCostUsd: 0.001 });
      expect(reader.trends).toHaveBeenCalledTimes(3);
    } finally { vi.useRealTimers(); }
  });
});

describe('PublishService', () => {
  it('enforces weighted text length and URL confirmation including bare domains', async () => {
    const { publish, writer } = publishFixture();
    await expect(publish.publish({ ...input, content: '中'.repeat(141) })).rejects.toMatchObject({ code: 'INVALID_POST', statusCode: 422 });
    await expect(publish.publish({ ...input, content: 'Read example.com' })).rejects.toMatchObject({ code: 'URL_CONFIRMATION_REQUIRED' });
    await expect(publish.publish({ ...input, content: 'https://example.com', splitUrlToReply: true })).rejects.toMatchObject({ code: 'INVALID_POST' });
    expect(writer.publish).not.toHaveBeenCalled();
    expect(preparePublish({ ...input, content: '中'.repeat(140) }).content).toHaveLength(140);
  });

  it('publishes one post under simultaneous same-key requests and rejects conflicting content', async () => {
    const { publish, writer, budget } = publishFixture();
    const results = await Promise.all(Array.from({ length: 15 }, () => publish.publish(input)));
    expect(new Set(results.map((task) => task.id)).size).toBe(1);
    expect(results[0]!.status).toBe('published');
    expect(writer.publish).toHaveBeenCalledTimes(1);
    expect(await budget.summary()).toMatchObject({ spentMicros: 15000, reservedMicros: 0 });
    await expect(publish.publish({ ...input, content: 'Different text' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', statusCode: 409 });
  });

  it('splits URLs into a reply and charges for both the text and URL posts', async () => {
    const { publish, writer, budget } = publishFixture();
    vi.mocked(writer.publish).mockResolvedValueOnce({ id: 'main' }).mockResolvedValueOnce({ id: 'reply' });
    const task = await publish.publish({ ...input, content: 'A useful note https://example.com', splitUrlToReply: true });
    expect(task).toMatchObject({ status: 'published', publishedTweetId: 'main', replyTweetId: 'reply', estimatedCostMicros: 215000 });
    expect(writer.publish).toHaveBeenNthCalledWith(1, 'A useful note');
    expect(writer.publish).toHaveBeenNthCalledWith(2, 'https://example.com', 'main');
    expect(await budget.summary()).toMatchObject({ spentMicros: 215000 });
  });

  it('reserves the full split operation before publishing its main post', async () => {
    const { publish, writer } = publishFixture(200000);
    await expect(publish.publish({ ...input, content: 'A useful note https://example.com', splitUrlToReply: true })).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    expect(writer.publish).not.toHaveBeenCalled();
  });

  it('preserves the main ID on reply failure and does not resend either post on retry', async () => {
    const { publish, writer, budget, tasks } = publishFixture();
    vi.mocked(writer.publish).mockResolvedValueOnce({ id: 'main' }).mockRejectedValueOnce(new Error('connection lost'));
    const split = { ...input, content: 'A useful note https://example.com', splitUrlToReply: true };
    const task = await publish.publish(split);
    expect(task).toMatchObject({ status: 'partial', publishedTweetId: 'main', replyTweetId: null, errorMessage: 'UPSTREAM_RESULT_UNKNOWN' });
    expect((await tasks.getByKey(input.idempotencyKey))?.publishedTweetId).toBe('main');
    await publish.publish(split);
    expect(writer.publish).toHaveBeenCalledTimes(2);
    expect(await budget.summary()).toMatchObject({ spentMicros: 215000, reservedMicros: 0 });
  });

  it('does not retry an ambiguous main publication and retains the conservative charge', async () => {
    const { publish, writer, budget } = publishFixture();
    vi.mocked(writer.publish).mockRejectedValue(new Error('request reached provider but response was lost'));
    expect((await publish.publish(input)).status).toBe('uncertain');
    expect((await publish.publish(input)).status).toBe('uncertain');
    expect(writer.publish).toHaveBeenCalledTimes(1);
    expect(await budget.summary()).toMatchObject({ spentMicros: 15000, reservedMicros: 0 });
  });

  it.each([false, true])('does not automatically retry depleted-credit failures and retains conservative accounting (reply=%s)', async (reply) => {
    const { publish, writer, budget, tasks } = publishFixture();
    if (reply) vi.mocked(writer.publish).mockResolvedValueOnce({ id: 'confirmed-main' });
    vi.mocked(writer.publish).mockRejectedValue(new DomainError('X_CREDITS_DEPLETED', 402, 'X API 余额不足'));
    const request = reply ? { ...input, content: 'A useful note https://example.com', splitUrlToReply: true } : input;
    const task = await publish.publish(request);
    expect(task).toMatchObject({ status: reply ? 'partial' : 'failed', errorMessage: 'X_CREDITS_DEPLETED', publishedTweetId: reply ? 'confirmed-main' : null });
    expect((await tasks.getByKey(request.idempotencyKey))?.status).toBe(task.status);
    expect((await publish.publish(request)).status).toBe(task.status);
    expect((await publish.retrySafe(request)).status).toBe(task.status);
    expect(writer.publish).toHaveBeenCalledTimes(reply ? 2 : 1);
    expect(await budget.summary()).toMatchObject({ spentMicros: reply ? 215000 : 15000, reservedMicros: 0 });
    expect((await budget.records())[0]?.status).toBe('uncertain');
  });

  it('rejects reusing a mock idempotency key for a live publication', async () => {
    const tasks = new MemoryTasks();
    const cache = new MemoryCache();
    const mockWriter: WriteAdapter = { mode: 'mock', textCostMicros: 0, urlCostMicros: 0, publish: vi.fn(async () => ({ id: 'mock' })) };
    await publishFixture(100000, mockWriter, cache, tasks).publish.publish(input);
    const live = publishFixture(100000, undefined, cache, tasks);
    await expect(live.publish.publish(input)).rejects.toBeInstanceOf(DomainError);
    expect(live.writer.publish).not.toHaveBeenCalled();
  });

  it.each([false, true])('preserves confirmed publication after a one-time final persistence failure (split=%s)', async (split) => {
    const tasks = new MemoryTasks();
    const originalUpdate = tasks.update.bind(tasks);
    let finalFailed = false;
    vi.spyOn(tasks, 'update').mockImplementation(async (task) => {
      if (task.status === 'published' && !finalFailed) { finalFailed = true; throw new Error('temporary storage failure'); }
      await originalUpdate(task);
    });
    const { publish, writer, budget } = publishFixture(1_000_000, undefined, new MemoryCache(), tasks);
    vi.mocked(writer.publish).mockResolvedValueOnce({ id: 'main' }).mockResolvedValueOnce({ id: 'reply' });
    const request = split ? { ...input, content: 'A useful note https://example.com', splitUrlToReply: true } : input;
    const task = await publish.publish(request);
    expect(task).toMatchObject({ status: 'published', publishedTweetId: 'main', errorMessage: null, mode: 'live' });
    expect(task.replyTweetId).toBe(split ? 'reply' : null);
    expect((await tasks.getByKey(input.idempotencyKey))?.status).toBe('published');
    await publish.publish(request);
    expect(writer.publish).toHaveBeenCalledTimes(split ? 2 : 1);
    expect(await budget.summary()).toMatchObject({ spentMicros: split ? 215000 : 15000, reservedMicros: 0 });
  });

  it('recovers a confirmed publishing task after persistent final-write failures without resending', async () => {
    const tasks = new MemoryTasks();
    const originalUpdate = tasks.update.bind(tasks);
    let storageDown = true;
    vi.spyOn(tasks, 'update').mockImplementation(async (task) => {
      if (task.status === 'published' && storageDown) throw new Error('storage unavailable');
      await originalUpdate(task);
    });
    const { publish, writer, budget } = publishFixture(1_000_000, undefined, new MemoryCache(), tasks);
    await expect(publish.publish(input)).rejects.toThrow('storage unavailable');
    expect(await tasks.getByKey(input.idempotencyKey)).toMatchObject({ status: 'publishing', publishedTweetId: 'published-main' });
    storageDown = false;
    expect((await publish.publish(input)).status).toBe('published');
    expect(writer.publish).toHaveBeenCalledTimes(1);
    expect(await budget.summary()).toMatchObject({ spentMicros: 15000, reservedMicros: 0 });
  });
});
