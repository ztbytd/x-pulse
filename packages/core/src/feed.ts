import { createHash, randomUUID } from 'node:crypto';
import { BudgetGuard } from './budget.js';
import { assertMicros, DomainError } from './errors.js';
import type { CacheStore, FeedQuery, FeedResult, Post, ReadAdapter, Snapshot, SnapshotStore, Trend } from './types.js';

type CachedSnapshot = Snapshot & { revision: string };
type TrendSnapshot = { trends: Trend[]; cachedAt: string; revision: string };
type CachedFailure = { code: string; statusCode: number };
const FAILURE_TTL_SECONDS = 15;
export interface TrendResult { trends: Trend[]; meta: FeedResult['meta'] }

export function hotScore(post: Post): number {
  return post.likes + post.retweets * 2.5 + post.replies * 1.8 + post.views / 500;
}

export function feedCacheKey(query: FeedQuery, mode: string): string {
  // Keep search syntax and letter case intact; e.g. OR is an upstream operator.
  const normalized = {
    mode, source: query.source, q: query.q?.trim() ?? '', limit: query.limit,
    lang: query.lang?.trim().toLowerCase() ?? '', minLikes: query.minLikes,
    sortBy: query.sortBy, excludeReplies: query.excludeReplies,
    excludeRetweets: query.excludeRetweets, windowHours: query.windowHours, woeid: query.woeid,
  };
  return `feed:${createHash('sha256').update(JSON.stringify(normalized)).digest('hex')}`;
}

export class FeedService {
  private readonly now: () => Date;
  private ttlSeconds: number;
  constructor(private readonly options: {
    reader: ReadAdapter; cache: CacheStore; snapshots: SnapshotStore; budget: BudgetGuard;
    cacheTtlSeconds: number; now?: () => Date;
  }) {
    this.now = options.now ?? (() => new Date());
    assertMicros(options.reader.maxReadCostMicros, 'maxReadCostMicros');
    assertMicros(options.reader.trendsCostMicros, 'trendsCostMicros');
    if (!Number.isFinite(options.cacheTtlSeconds) || options.cacheTtlSeconds <= 0) throw new DomainError('INVALID_TTL', 422, 'Cache TTL must be positive');
    this.ttlSeconds = options.cacheTtlSeconds;
  }

  get cacheTtlSeconds(): number { return this.ttlSeconds; }

  updateTtl(cacheTtlSeconds: number): void {
    if (!Number.isInteger(cacheTtlSeconds) || cacheTtlSeconds < 30 || cacheTtlSeconds > 86400) throw new DomainError('INVALID_TTL', 422, 'Cache TTL must be 30–86400 seconds');
    this.ttlSeconds = cacheTtlSeconds;
  }

  private async effectiveTtl(): Promise<number> {
    // In-flight reservations also occupy budget, so a concurrent group of
    // requests can enter the warning zone before those requests settle.
    try {
      const summary = await this.options.budget.summary();
      const limit = this.options.budget.monthlyLimitMicros;
      if (limit <= 0 || summary.spentMicros + summary.reservedMicros >= limit * 0.7) return Math.max(this.ttlSeconds, 1800);
      return this.ttlSeconds;
    } catch {
      // A statistics lookup after a successful paid read must not discard its
      // data or trigger another provider call. Keep the conservative longer TTL.
      return Math.max(this.ttlSeconds, 1800);
    }
  }

  private meta(cachedAt: string, fromCache: boolean, stale = false, costMicros = 0, reason?: string): FeedResult['meta'] {
    return { fromCache, stale, cachedAt, estimatedCostUsd: costMicros / 1_000_000, mode: this.options.reader.mode, ...(reason ? { reason } : {}) };
  }

  private failure(error: unknown): CachedFailure {
    if (error instanceof DomainError) return { code: error.code, statusCode: error.statusCode };
    return { code: 'UPSTREAM_UNAVAILABLE', statusCode: 503 };
  }

  private failureError(failure: CachedFailure): DomainError {
    // Store and expose stable codes, never provider messages, request URLs or credentials.
    const message = failure.code === 'BUDGET_EXCEEDED'
      ? 'Monthly API budget is exhausted or reserved by another operation'
      : 'This query is temporarily unavailable; retry after the failure cooldown';
    return new DomainError(failure.code, failure.statusCode, message);
  }

  async getPosts(query: FeedQuery): Promise<FeedResult> {
    if (query.source === 'keyword' && !query.q?.trim()) throw new DomainError('EMPTY_QUERY', 422, 'A keyword query is required');
    const { cache, snapshots, reader, budget } = this.options;
    const key = feedCacheKey(query, reader.mode);
    const failureKey = `${key}:failure`;
    let incurredMicros = 0;
    const fallback = async (failure: CachedFailure, costMicros: number): Promise<FeedResult> => {
      const snapshot = await snapshots.get(key);
      if (snapshot) return { posts: snapshot.posts, meta: this.meta(snapshot.cachedAt, true, true, costMicros, failure.code) };
      throw this.failureError(failure);
    };
    try {
      // A forced refresh also respects the provider failure cooldown.
      const cooling = await cache.get<CachedFailure>(failureKey);
      if (cooling) return await fallback(cooling, 0);
      const initial = await cache.get<CachedSnapshot>(key);
      if (initial && !query.forceRefresh) {
        await budget.cacheHit();
        return { posts: initial.posts, meta: this.meta(initial.cachedAt, true) };
      }
      return await cache.withLock(key, async () => {
        const failure = await cache.get<CachedFailure>(failureKey);
        if (failure) return fallback(failure, 0);
        const current = await cache.get<CachedSnapshot>(key);
        // A revision also coalesces forced requests when the clock has millisecond precision.
        if (current && (!query.forceRefresh || current.revision !== initial?.revision)) {
          await budget.cacheHit();
          return { posts: current.posts, meta: this.meta(current.cachedAt, true) };
        }
        try {
          await reader.ensureReady?.();
          const reservation = await budget.reserve({ amountMicros: reader.maxReadCostMicros, kind: 'read', provider: reader.mode === 'mock' ? 'mock' : 'twitterapi_io', operationKey: key });
          incurredMicros = reader.maxReadCostMicros;
          let response: Awaited<ReturnType<ReadAdapter['search']>>;
          try {
            response = await reader.search({ ...query, q: query.q?.trim() });
            assertMicros(response.costMicros, 'read costMicros');
          } catch (error) {
            const preflight = error instanceof DomainError && ['CREDENTIALS_UNAVAILABLE', 'MASTER_KEY_REQUIRED', 'CREDENTIAL_DECRYPT_FAILED'].includes(error.code);
            await budget.settle(reservation, { status: preflight ? 'released' : 'uncertain', costMicros: preflight ? 0 : reader.maxReadCostMicros, itemsCount: 0 });
            if (preflight) incurredMicros = 0;
            throw error;
          }
          await budget.settle(reservation, { status: 'charged', costMicros: response.costMicros, itemsCount: response.posts.length, httpStatus: 200 });
          incurredMicros = response.costMicros;
          const now = this.now().getTime();
          const cutoff = now - query.windowHours * 3_600_000;
          const unique = new Map<string, Post>();
          for (const post of response.posts) {
            const createdAt = Date.parse(post.createdAt);
            if (unique.has(post.id) || !Number.isFinite(createdAt) || createdAt < cutoff || createdAt > now) continue;
            if (post.likes < query.minLikes || (query.lang && post.lang.toLowerCase() !== query.lang.toLowerCase())) continue;
            if ((query.excludeReplies && post.isReply) || (query.excludeRetweets && post.isRetweet)) continue;
            unique.set(post.id, { ...post, hotScore: hotScore(post) });
          }
          const posts = [...unique.values()].sort((a, b) => {
            const scoreA = query.sortBy === 'score' ? a.hotScore! : a[query.sortBy];
            const scoreB = query.sortBy === 'score' ? b.hotScore! : b[query.sortBy];
            return scoreB - scoreA || a.id.localeCompare(b.id);
          }).slice(0, query.limit);
          const snapshot: CachedSnapshot = { key, posts, cachedAt: this.now().toISOString(), revision: randomUUID() };
          await snapshots.save(snapshot);
          await cache.set(key, snapshot, await this.effectiveTtl());
          return { posts, meta: this.meta(snapshot.cachedAt, false, false, response.costMicros) };
        } catch (error) {
          const failure = this.failure(error);
          await cache.set(failureKey, failure, FAILURE_TTL_SECONDS).catch(() => undefined);
          return fallback(failure, incurredMicros);
        }
      });
    } catch (error) {
      // Also permits snapshots when Redis itself is unavailable.
      return fallback(this.failure(error), incurredMicros);
    }
  }

  async getTrends(woeid: number, forceRefresh = false): Promise<TrendResult> {
    const { cache, reader, budget } = this.options;
    const key = `trends:${reader.mode}:${woeid}`;
    const failureKey = `${key}:failure`;
    let initial: TrendSnapshot | null = null;
    let incurredMicros = 0;
    const fallback = async (failure: CachedFailure, costMicros: number): Promise<TrendResult> => {
      const history = await cache.get<TrendSnapshot>(`${key}:history`).catch(() => null);
      const snapshot = history ?? initial;
      if (snapshot) return { trends: snapshot.trends, meta: this.meta(snapshot.cachedAt, true, true, costMicros, failure.code) };
      throw this.failureError(failure);
    };
    try {
      const cooling = await cache.get<CachedFailure>(failureKey);
      if (cooling) return await fallback(cooling, 0);
      initial = await cache.get<TrendSnapshot>(key);
      if (initial && !forceRefresh) {
        await budget.cacheHit();
        return { trends: initial.trends, meta: this.meta(initial.cachedAt, true) };
      }
      return await cache.withLock(key, async () => {
        const failure = await cache.get<CachedFailure>(failureKey);
        if (failure) return fallback(failure, 0);
        const current = await cache.get<TrendSnapshot>(key);
        if (current && (!forceRefresh || current.revision !== initial?.revision)) {
          await budget.cacheHit();
          return { trends: current.trends, meta: this.meta(current.cachedAt, true) };
        }
        try {
          await reader.ensureReady?.();
          const reservation = await budget.reserve({ amountMicros: reader.trendsCostMicros, kind: 'trends', provider: reader.mode === 'mock' ? 'mock' : 'twitterapi_io', operationKey: key });
          incurredMicros = reader.trendsCostMicros;
          let response: Awaited<ReturnType<ReadAdapter['trends']>>;
          try {
            response = await reader.trends(woeid);
            assertMicros(response.costMicros, 'trends costMicros');
          } catch (error) {
            const preflight = error instanceof DomainError && ['CREDENTIALS_UNAVAILABLE', 'MASTER_KEY_REQUIRED', 'CREDENTIAL_DECRYPT_FAILED'].includes(error.code);
            await budget.settle(reservation, { status: preflight ? 'released' : 'uncertain', costMicros: preflight ? 0 : reader.trendsCostMicros, itemsCount: 0 });
            if (preflight) incurredMicros = 0;
            throw error;
          }
          await budget.settle(reservation, { status: 'charged', costMicros: response.costMicros, itemsCount: response.trends.length, httpStatus: 200 });
          incurredMicros = response.costMicros;
          const snapshot: TrendSnapshot = { trends: response.trends, cachedAt: this.now().toISOString(), revision: randomUUID() };
          await cache.set(`${key}:history`, snapshot, 30 * 24 * 3600);
          await cache.set(key, snapshot, 30 * 60);
          return { trends: snapshot.trends, meta: this.meta(snapshot.cachedAt, false, false, response.costMicros) };
        } catch (error) {
          const failure = this.failure(error);
          await cache.set(failureKey, failure, FAILURE_TTL_SECONDS).catch(() => undefined);
          return fallback(failure, incurredMicros);
        }
      });
    } catch (error) {
      return fallback(this.failure(error), incurredMicros);
    }
  }
}
