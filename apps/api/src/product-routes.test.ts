import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BudgetGuard, DomainError, FeedService, MemoryBookmarks, MemoryCache, MemoryDrafts,
  MemoryLedger, MemoryPreferences, MemorySnapshots, MockReadAdapter,
  type Mode, type UserPreferences,
} from '@x-pulse/core';
import { registerProductRoutes } from './product-routes.js';

const apps: ReturnType<typeof Fastify>[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map(app => app.close())); });
const defaults: UserPreferences = { cacheTtlSeconds: 900, monthlyBudgetUsd: 10, defaultWoeid: 1 };
function setup(options: { mode?: Mode; bookmarks?: MemoryBookmarks; drafts?: MemoryDrafts; preferences?: MemoryPreferences } = {}) {
  const app = Fastify();
  apps.push(app);
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof DomainError) return reply.code(error.statusCode).send({ error: { code: error.code } });
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR' } });
  });
  const budget = new BudgetGuard(new MemoryLedger(), { monthlyLimitMicros: 10_000_000 });
  const feed = new FeedService({ budget, cache: new MemoryCache(), snapshots: new MemorySnapshots(), reader: new MockReadAdapter(), cacheTtlSeconds: 900 });
  const bookmarks = options.bookmarks ?? new MemoryBookmarks();
  const drafts = options.drafts ?? new MemoryDrafts();
  const preferences = options.preferences ?? new MemoryPreferences();
  registerProductRoutes(app, { bookmarks, drafts, preferences, budget, feed, mode: options.mode ?? 'mock', defaultPreferences: defaults });
  return { app, budget, feed, bookmarks, drafts, preferences };
}
async function fixturePost() {
  const reader = new MockReadAdapter();
  return (await reader.search({ source: 'global', limit: 20, minLikes: 100, sortBy: 'score', excludeReplies: true, excludeRetweets: true, windowHours: 24, woeid: 1, forceRefresh: false })).posts[0]!;
}

describe('bookmarks', () => {
  it('saves validated snapshots once per post and mode', async () => {
    const { app } = setup();
    const post = await fixturePost();
    const first = await app.inject({ method: 'POST', url: '/api/v1/bookmarks', payload: { post, note: 'A useful example' } });
    expect(first.statusCode).toBe(201);
    expect(first.json().bookmark).toMatchObject({ post, note: 'A useful example', mode: 'mock' });
    const repeated = await app.inject({ method: 'POST', url: '/api/v1/bookmarks', payload: { post, note: 'Updated note' } });
    expect(repeated.json().bookmark.id).toBe(first.json().bookmark.id);
    expect((await app.inject('/api/v1/bookmarks')).json().bookmarks).toHaveLength(1);
    const removed = await app.inject({ method: 'DELETE', url: `/api/v1/bookmarks/${first.json().bookmark.id}` });
    expect(removed.statusCode).toBe(204);
    expect((await app.inject('/api/v1/bookmarks')).json().bookmarks).toEqual([]);
  });
  it('rejects incomplete snapshots, unsafe links and invalid metrics', async () => {
    const { app } = setup();
    const post = await fixturePost();
    for (const invalid of [{ text: 'incomplete' }, { ...post, url: 'javascript:alert(1)' }, { ...post, url: 'not a URL' }, { ...post, mediaUrls: ['javascript:alert(1)'] }, { ...post, likes: -1 }, { ...post, createdAt: 'yesterday' }]) {
      expect((await app.inject({ method: 'POST', url: '/api/v1/bookmarks', payload: { post: invalid } })).statusCode).toBe(400);
    }
    expect((await app.inject('/api/v1/bookmarks')).json().bookmarks).toEqual([]);
  });
  it('round-trips optional author avatars while rejecting unsafe avatar URLs', async () => {
    const { app } = setup();
    const post = { ...await fixturePost(), authorAvatarUrl: 'https://pbs.twimg.com/profile_images/42/avatar_normal.jpg' };
    const saved = await app.inject({ method: 'POST', url: '/api/v1/bookmarks', payload: { post } });
    expect(saved.statusCode).toBe(201);
    expect(saved.json().bookmark.post.authorAvatarUrl).toBe(post.authorAvatarUrl);
    expect((await app.inject('/api/v1/bookmarks')).json().bookmarks[0].post.authorAvatarUrl).toBe(post.authorAvatarUrl);
    for (const authorAvatarUrl of ['javascript:alert(1)', 'data:image/svg+xml,test', 'http://pbs.twimg.com/avatar.jpg', 'https://user:password@pbs.twimg.com/avatar.jpg']) {
      const response = await app.inject({ method: 'POST', url: '/api/v1/bookmarks', payload: { post: { ...post, authorAvatarUrl } } });
      expect(response.statusCode).toBe(400);
    }
    expect((await app.inject('/api/v1/bookmarks')).json().bookmarks).toHaveLength(1);
  });
  it('does not disclose or delete another mode’s bookmark', async () => {
    const bookmarks = new MemoryBookmarks();
    const mock = setup({ bookmarks });
    const live = setup({ bookmarks, mode: 'live' });
    const post = await fixturePost();
    const saved = (await mock.app.inject({ method: 'POST', url: '/api/v1/bookmarks', payload: { post } })).json().bookmark;
    expect((await live.app.inject('/api/v1/bookmarks')).json().bookmarks).toEqual([]);
    expect((await live.app.inject({ method: 'DELETE', url: `/api/v1/bookmarks/${saved.id}` })).statusCode).toBe(404);
    const liveSaved = (await live.app.inject({ method: 'POST', url: '/api/v1/bookmarks', payload: { post } })).json().bookmark;
    expect(liveSaved.id).not.toBe(saved.id);
    expect((await mock.app.inject('/api/v1/bookmarks')).json().bookmarks).toHaveLength(1);
  });
});

describe('drafts', () => {
  it('persists unfinished and overlength text without publishing it', async () => {
    const { app } = setup();
    const created = await app.inject({ method: 'POST', url: '/api/v1/drafts', payload: { content: '' } });
    expect(created.statusCode).toBe(201);
    const id = created.json().draft.id;
    const content = '未完成的草稿'.repeat(100);
    const edited = await app.inject({ method: 'PUT', url: `/api/v1/drafts/${id}`, payload: { content, allowUrl: true } });
    expect(edited.statusCode).toBe(200);
    expect(edited.json().draft).toMatchObject({ id, content, allowUrl: true, splitUrlToReply: false, mode: 'mock' });
    expect((await app.inject('/api/v1/drafts')).json().drafts).toHaveLength(1);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/drafts/${id}` })).statusCode).toBe(204);
    expect((await app.inject({ method: 'PUT', url: `/api/v1/drafts/${id}`, payload: { content: 'removed' } })).statusCode).toBe(404);
  });
  it('isolates updates and deletion between modes', async () => {
    const drafts = new MemoryDrafts();
    const mock = setup({ drafts });
    const live = setup({ drafts, mode: 'live' });
    const saved = (await mock.app.inject({ method: 'POST', url: '/api/v1/drafts', payload: { content: 'Mock draft' } })).json().draft;
    expect((await live.app.inject('/api/v1/drafts')).json().drafts).toEqual([]);
    expect((await live.app.inject({ method: 'PUT', url: `/api/v1/drafts/${saved.id}`, payload: { content: 'changed' } })).statusCode).toBe(404);
    expect((await live.app.inject({ method: 'DELETE', url: `/api/v1/drafts/${saved.id}` })).statusCode).toBe(404);
    expect((await mock.app.inject('/api/v1/drafts')).json().drafts[0].content).toBe('Mock draft');
  });
  it('rejects oversized text and client-supplied modes', async () => {
    const { app } = setup();
    for (const payload of [{ content: 'x'.repeat(10001) }, { content: 'draft', mode: 'live' }, { content: 'draft', allowUrl: 'false' }]) {
      expect((await app.inject({ method: 'POST', url: '/api/v1/drafts', payload })).statusCode).toBe(400);
    }
  });
});

describe('preferences', () => {
  it('applies saved budget and TTL while retaining existing reservations', async () => {
    const { app, budget, feed } = setup();
    const reservation = await budget.reserve({ amountMicros: 50, kind: 'read', provider: 'test', operationKey: 'held' });
    const response = await app.inject({ method: 'PATCH', url: '/api/v1/preferences', payload: { monthlyBudgetUsd: 0, cacheTtlSeconds: 300, defaultWoeid: 23424856 } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ monthlyBudgetUsd: 0, cacheTtlSeconds: 300, defaultWoeid: 23424856, scope: 'single-process' });
    expect(budget.monthlyLimitMicros).toBe(0);
    expect(feed.cacheTtlSeconds).toBe(300);
    expect((await budget.summary()).reservedMicros).toBe(50);
    await expect(budget.reserve({ amountMicros: 1, kind: 'read', provider: 'test', operationKey: 'blocked' })).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    await budget.settle(reservation, { status: 'charged', costMicros: 50, itemsCount: 1 });
    expect((await budget.summary()).spentMicros).toBe(50);
  });
  it('merges concurrent patches and separates modes', async () => {
    const preferences = new MemoryPreferences();
    const mock = setup({ preferences });
    const live = setup({ preferences, mode: 'live' });
    await Promise.all([
      mock.app.inject({ method: 'PATCH', url: '/api/v1/preferences', payload: { cacheTtlSeconds: 1800 } }),
      mock.app.inject({ method: 'PATCH', url: '/api/v1/preferences', payload: { monthlyBudgetUsd: 1.234567 } }),
    ]);
    expect((await mock.app.inject('/api/v1/preferences')).json()).toMatchObject({ cacheTtlSeconds: 1800, monthlyBudgetUsd: 1.234567, defaultWoeid: 1 });
    expect(mock.budget.monthlyLimitMicros).toBe(1_234_567);
    expect((await live.app.inject('/api/v1/preferences')).json()).toMatchObject(defaults);
  });
  it('does not save invalid or secret settings', async () => {
    const { app, budget } = setup();
    for (const payload of [{}, { cacheTtlSeconds: 60 }, { monthlyBudgetUsd: -1 }, { monthlyBudgetUsd: 1.0000001 }, { monthlyBudgetUsd: '10' }, { defaultWoeid: 0 }, { apiKey: 'should-not-store' }]) {
      expect((await app.inject({ method: 'PATCH', url: '/api/v1/preferences', payload })).statusCode).toBe(400);
    }
    expect((await app.inject('/api/v1/preferences')).json()).toMatchObject(defaults);
    expect(budget.monthlyLimitMicros).toBe(10_000_000);
  });
});
