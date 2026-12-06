import { describe, expect, it, vi } from 'vitest';
import { BudgetGuard, FeedService, MemoryCache, MemoryLedger, MemorySnapshots, MockReadAdapter, type FeedQuery } from './index.js';

const query: FeedQuery = { source: 'global', limit: 20, minLikes: 100, sortBy: 'score', excludeReplies: true, excludeRetweets: true, windowHours: 24, woeid: 1, forceRefresh: false };
function setup(ttl = 900) {
  const now = () => new Date('2026-12-06T00:00:00Z');
  const budget = new BudgetGuard(new MemoryLedger(), { monthlyLimitMicros: 100, now });
  const cache = new MemoryCache(); const reader = new MockReadAdapter({ now });
  const feed = new FeedService({ budget, cache, reader, snapshots: new MemorySnapshots(), cacheTtlSeconds: ttl, now });
  const write = vi.spyOn(cache, 'set');
  async function spend(amountMicros: number) {
    const id = await budget.reserve({ amountMicros, kind: 'read', provider: 'threshold-fixture', operationKey: `spent-${amountMicros}` });
    await budget.settle(id, { status: 'charged', costMicros: amountMicros, itemsCount: 1 });
  }
  return { budget, cache, reader, feed, write, spend };
}

describe('budget-aware feed TTL', () => {
  it('keeps the configured TTL below 70% and extends it at the exact threshold', async () => {
    const env = setup();
    await env.spend(69); await env.feed.getPosts(query);
    expect(env.write.mock.calls[0]?.[2]).toBe(900);
    await env.spend(1); await env.feed.getPosts({ ...query, minLikes: 101 });
    expect(env.write.mock.calls[1]?.[2]).toBe(1800);
    expect(env.feed.cacheTtlSeconds).toBe(900);
  });
  it('includes pending reservations and preserves a user TTL longer than 30 minutes', async () => {
    const env = setup(3600);
    await env.budget.reserve({ amountMicros: 70, kind: 'write', provider: 'threshold-fixture', operationKey: 'pending' });
    await env.feed.getPosts(query);
    expect(env.write.mock.calls[0]?.[2]).toBe(3600);
    expect((await env.budget.summary()).reservedMicros).toBe(70);
  });
  it('does not repeat the provider call or budget summary lookup on a cache hit', async () => {
    const env = setup(); const read = vi.spyOn(env.reader, 'search');
    await env.spend(70); await env.feed.getPosts(query);
    const summary = vi.spyOn(env.budget, 'summary');
    const cached = await env.feed.getPosts(query);
    expect(cached.meta).toMatchObject({ fromCache: true, estimatedCostUsd: 0 });
    expect(read).toHaveBeenCalledTimes(1); expect(summary).not.toHaveBeenCalled();
    expect(env.write).toHaveBeenCalledTimes(1);
  });
  it('retains a successful snapshot with the longer TTL if statistics temporarily fail', async () => {
    const env = setup(); vi.spyOn(env.budget, 'summary').mockRejectedValue(new Error('temporary database error'));
    const result = await env.feed.getPosts(query);
    expect(result.meta.stale).toBe(false);
    expect(env.write.mock.calls[0]?.[2]).toBe(1800);
  });
});
