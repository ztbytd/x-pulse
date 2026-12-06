import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BudgetGuard,
  FeedService,
  PublishService,
  MemoryCache,
  MemoryLedger,
  MemorySnapshots,
  MemoryTasks,
  MemoryKeywords,
  MockReadAdapter,
  MockWriteAdapter,
  type ReadAdapter,
  type Mode,
} from '@x-pulse/core';
import { buildApp } from './app.js';

const runningApps: ReturnType<typeof buildApp>[] = [];
afterEach(async () => { await Promise.all(runningApps.splice(0).map((app) => app.close())); });

function setup(options: { adminToken?: string; monthlyLimitMicros?: number; reader?: ReadAdapter; mode?: Mode; tasks?: MemoryTasks } = {}) {
  const cache = new MemoryCache();
  const ledger = new MemoryLedger();
  const reader = options.reader ?? new MockReadAdapter();
  const writer = new MockWriteAdapter();
  const tasks = options.tasks ?? new MemoryTasks();
  const budget = new BudgetGuard(ledger, { monthlyLimitMicros: options.monthlyLimitMicros ?? 10_000_000 });
  const feed = new FeedService({ reader, cache, snapshots: new MemorySnapshots(), budget, cacheTtlSeconds: 900 });
  const publish = new PublishService({ writer, cache, tasks, budget });
  const app = buildApp({ feed, publish, budget, keywords: new MemoryKeywords(), tasks, mode: options.mode ?? 'mock', adminToken: options.adminToken });
  runningApps.push(app);
  return { app, reader, writer, feed, budget, tasks };
}

describe('API boundary', () => {
  it('exposes a public health check and labels Mock responses', async () => {
    const { app } = setup();
    expect((await app.inject('/health')).json()).toEqual({ status: 'ok', service: 'x-pulse-api', mode: 'mock' });
    const response = await app.inject('/api/v1/hot/posts');
    expect(response.statusCode).toBe(200);
    expect(response.json().meta).toMatchObject({ mode: 'mock', estimatedCostUsd: 0, fromCache: false });
  });

  it('protects every API route with a configured Bearer token', async () => {
    const { app } = setup({ adminToken: 'test-admin-token' });
    for (const url of ['/api/v1/hot/posts', '/api/v1/billing/summary', '/api/v1/posts/tasks', '/api/v1/keywords']) {
      expect((await app.inject(url)).statusCode).toBe(401);
    }
    expect((await app.inject({ url: '/api/v1/hot/posts', headers: { authorization: 'Bearer wrong' } })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/v1/hot/posts', headers: { authorization: 'Bearer test-admin-token' } })).statusCode).toBe(200);
    expect((await app.inject('/health')).statusCode).toBe(200);
  });

  it('rejects malformed filters and does not coerce false into true', async () => {
    const { app, reader } = setup();
    const read = vi.spyOn(reader, 'search');
    for (const url of [
      '/api/v1/hot/posts?limit=15',
      '/api/v1/hot/posts?minLikes=-1',
      '/api/v1/hot/posts?minLikes=1.2',
      '/api/v1/hot/posts?forceRefresh=1',
      '/api/v1/hot/posts?excludeReplies=FALSE',
      '/api/v1/hot/posts?lang=zh_CN',
      '/api/v1/hot/posts?minLikes=9007199254740992',
      '/api/v1/hot/posts?windowHours=72',
      '/api/v1/search/posts?q=%20%20',
      '/api/v1/search/posts',
      '/api/v1/billing/summary?month=2026-13',
      '/api/v1/billing/summary?month=2026-1',
    ]) expect((await app.inject(url)).statusCode).toBe(400);
    expect(read).not.toHaveBeenCalled();
    expect((await app.inject('/api/v1/hot/posts?excludeReplies=false&excludeRetweets=false&forceRefresh=false')).statusCode).toBe(200);
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ excludeReplies: false, excludeRetweets: false, forceRefresh: false }));
  });

  it('preserves advanced search syntax and explicit sorting, language and time filters', async () => {
    const { app, reader } = setup();
    const read = vi.spyOn(reader, 'search');
    const query = new URLSearchParams({ q: '"AI Agent" OR LLM', limit: '10', lang: 'en', windowHours: '168', sortBy: 'views', minLikes: '5000', excludeReplies: 'false', excludeRetweets: 'false' });
    const response = await app.inject(`/api/v1/search/posts?${query}`);
    expect(response.statusCode).toBe(200);
    expect(read).toHaveBeenCalledWith(expect.objectContaining({
      q: '"AI Agent" OR LLM', source: 'keyword', limit: 10, lang: 'en', windowHours: 168,
      sortBy: 'views', minLikes: 5000, excludeReplies: false, excludeRetweets: false, woeid: 1,
    }));
  });

  it('returns the second feed request from cache with zero cost', async () => {
    const { app, reader } = setup();
    const read = vi.spyOn(reader, 'search');
    const first = await app.inject('/api/v1/search/posts?q=AI&limit=10');
    const second = await app.inject('/api/v1/search/posts?q=AI&limit=10');
    expect(first.statusCode).toBe(200);
    expect(second.json().meta).toMatchObject({ fromCache: true, estimatedCostUsd: 0 });
    expect(read).toHaveBeenCalledTimes(1);
    expect(second.json().posts.length).toBeLessThanOrEqual(10);
    expect((await app.inject('/api/v1/billing/summary')).json().cacheHits).toBe(1);
  });

  it('shares the force refresh limit across endpoints and ignores forged forwarding headers', async () => {
    const { app } = setup();
    expect((await app.inject('/api/v1/hot/posts?forceRefresh=true')).statusCode).toBe(200);
    expect((await app.inject('/api/v1/hot/trends?forceRefresh=true')).statusCode).toBe(200);
    const limited = await app.inject({ url: '/api/v1/search/posts?q=AI&forceRefresh=true', headers: { 'x-forwarded-for': '198.51.100.2' } });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBe('60');
  });

  it('does not expose internal failure details', async () => {
    const { app, feed } = setup();
    vi.spyOn(feed, 'getPosts').mockRejectedValue(new Error('secret-upstream-token'));
    const response = await app.inject('/api/v1/hot/posts');
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('secret-upstream-token');
    expect(response.json().error.code).toBe('INTERNAL_ERROR');
  });

  it('rejects unsupported live regional feed queries before invoking the service', async () => {
    const { app, feed } = setup({ mode: 'live', adminToken: 'test-admin-token' });
    const getPosts = vi.spyOn(feed, 'getPosts');
    const response = await app.inject({ url: '/api/v1/hot/posts?woeid=23424977', headers: { authorization: 'Bearer test-admin-token' } });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('REGION_FEED_UNSUPPORTED');
    expect(getPosts).not.toHaveBeenCalled();
    expect(() => setup({ mode: 'live' })).toThrow('Live mode requires ADMIN_TOKEN');
  });
});

describe('publish and stored resources', () => {
  it('publishes once when duplicate requests arrive concurrently', async () => {
    const { app, writer } = setup();
    const send = vi.spyOn(writer, 'publish');
    const request = { method: 'POST' as const, url: '/api/v1/posts/publish', payload: { content: 'X-Pulse mock publish', idempotencyKey: 'publish-test-001' } };
    const responses = await Promise.all([app.inject(request), app.inject(request)]);
    expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
    expect(responses[0]!.json().task.id).toBe(responses[1]!.json().task.id);
    expect(send).toHaveBeenCalledTimes(1);
    expect(responses[0]!.json().mode).toBe('mock');
    expect(responses[0]!.json().task.mode).toBe('mock');
    const conflict = await app.inject({ ...request, payload: { ...request.payload, content: 'Different content' } });
    expect(conflict.statusCode).toBe(409);
    expect((await app.inject('/api/v1/posts/tasks')).json().tasks).toHaveLength(1);
  });

  it('requires URL cost confirmation and validates weighted text length', async () => {
    const { app, writer } = setup();
    const send = vi.spyOn(writer, 'publish');
    const base = { method: 'POST' as const, url: '/api/v1/posts/publish' };
    const urlResponse = await app.inject({ ...base, payload: { content: 'Read https://example.com', idempotencyKey: 'url-test-0001' } });
    expect(urlResponse.statusCode).toBe(422);
    const tooLong = await app.inject({ ...base, payload: { content: '中'.repeat(141), idempotencyKey: 'long-test-0001' } });
    expect(tooLong.statusCode).toBe(422);
    expect(send).not.toHaveBeenCalled();
    const confirmed = await app.inject({ ...base, payload: { content: 'Read https://example.com', idempotencyKey: 'url-test-0002', allowUrl: true } });
    expect(confirmed.statusCode).toBe(200);
  });

  it('reports optional services unavailable when no adapters are supplied', async () => {
    const { app, writer } = setup();
    const send = vi.spyOn(writer, 'publish');
    const base = { method: 'POST' as const, url: '/api/v1/posts/publish' };
    for (const extra of [{ scheduledAt: '2030-01-01T08:00:00+08:00' }, { mediaIds: ['00000000-0000-4000-8000-000000000001'] }]) {
      expect((await app.inject({ ...base, payload: { content: 'Example', idempotencyKey: 'future-test-0001', ...extra } })).statusCode).toBe(501);
    }
    expect((await app.inject({ method: 'POST', url: '/api/v1/media/upload' })).statusCode).toBe(501);
    expect(send).not.toHaveBeenCalled();
    const connection = await app.inject({ method: 'POST', url: '/api/v1/settings/test-connection', payload: { provider: 'x_official' } });
    expect(connection.json()).toMatchObject({ mode: 'mock', connected: false });
  });

  it('stores and deletes watched keywords while marking background polling inactive', async () => {
    const { app } = setup();
    const create = await app.inject({ method: 'POST', url: '/api/v1/keywords', payload: { keyword: 'AI Agent', minLikes: 500, lang: 'en' } });
    expect(create.statusCode).toBe(201);
    expect(create.json().pollingEnabled).toBe(false);
    expect((await app.inject('/api/v1/keywords')).json().keywords).toHaveLength(1);
    const id = create.json().keyword.id;
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/keywords/${id}` })).statusCode).toBe(204);
    expect((await app.inject('/api/v1/keywords')).json().keywords).toHaveLength(0);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/keywords/${id}` })).statusCode).toBe(404);
  });

  it('keeps Mock publish history out of live task lists', async () => {
    const tasks = new MemoryTasks();
    const createdAt = new Date().toISOString();
    for (const mode of ['mock', 'live'] as const) {
      await tasks.create({
        id: randomUUID(), mode, idempotencyKey: `${mode}-history-001`, requestHash: `${mode}-hash`,
        content: `${mode} history example`, replyContent: null, status: 'published',
        publishedTweetId: `${mode}-post-id`, replyTweetId: null, estimatedCostMicros: mode === 'mock' ? 0 : 15000,
        errorMessage: null, createdAt, updatedAt: createdAt,
      });
    }
    const { app: mockApp } = setup({ tasks });
    const { app: liveApp } = setup({ tasks, mode: 'live', adminToken: 'test-admin-token' });
    const mockHistory = (await mockApp.inject('/api/v1/posts/tasks')).json();
    const liveHistory = (await liveApp.inject({ url: '/api/v1/posts/tasks', headers: { authorization: 'Bearer test-admin-token' } })).json();
    expect(mockHistory.mode).toBe('mock');
    expect(mockHistory.tasks).toEqual([expect.objectContaining({ mode: 'mock', idempotencyKey: 'mock-history-001' })]);
    expect(liveHistory.mode).toBe('live');
    expect(liveHistory.tasks).toEqual([expect.objectContaining({ mode: 'live', idempotencyKey: 'live-history-001' })]);
  });

  it('returns a budget failure before calling a paid upstream', async () => {
    const reader: ReadAdapter = {
      mode: 'live', maxReadCostMicros: 3000, trendsCostMicros: 100,
      search: vi.fn(async () => ({ posts: [], costMicros: 3000 })),
      trends: vi.fn(async () => ({ trends: [], costMicros: 100 })),
    };
    const { app } = setup({ reader, monthlyLimitMicros: 1 });
    const response = await app.inject('/api/v1/hot/posts');
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('BUDGET_EXCEEDED');
    expect(reader.search).not.toHaveBeenCalled();
  });

  it('reports charged costs and pending reservations in the budget watermark', async () => {
    const { app, budget } = setup({ monthlyLimitMicros: 1000 });
    const charged = await budget.reserve({ amountMicros: 700, kind: 'read', provider: 'test', operationKey: 'budget-api-charged' });
    await budget.settle(charged, { status: 'charged', costMicros: 700, itemsCount: 20 });
    const warning = (await app.inject('/api/v1/billing/summary')).json();
    expect(warning).toMatchObject({ budgetMicros: 1000, remainingMicros: 300, usedPercent: 70, watermark: 'warning', readCostUsd: 0.0007 });
    await budget.reserve({ amountMicros: 300, kind: 'write', provider: 'test', operationKey: 'budget-api-pending' });
    const exhausted = (await app.inject('/api/v1/billing/summary')).json();
    expect(exhausted).toMatchObject({ spentMicros: 700, reservedMicros: 300, remainingMicros: 0, usedPercent: 100, watermark: 'exhausted' });
    expect(exhausted.daily).toEqual([expect.objectContaining({ readMicros: 700, reservedMicros: 300 })]);
  });
});
