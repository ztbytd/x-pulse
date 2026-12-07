import { createHash, randomUUID } from 'node:crypto';
import {
  DomainError, preparePublish,
  type BudgetGuard, type CacheStore, type FeedService, type KeywordStore,
  type Mode, type PublishInput, type PublishTask, type ScheduledPost, type ScheduledStore, type ScheduleInput,
} from '@x-pulse/core';

export interface ScheduleQueue {
  enqueue(post: ScheduledPost): Promise<void>;
  remove(id: string): Promise<void>;
}
export interface ScheduledPublisher {
  publish(input: PublishInput): Promise<PublishTask>;
  retrySafe?(input: PublishInput): Promise<PublishTask>;
}
export interface SchedulerOptions {
  store: ScheduledStore;
  publish: ScheduledPublisher;
  feed: FeedService;
  keywords: KeywordStore;
  budget: BudgetGuard;
  cache: CacheStore;
  mode: Mode;
  now?: () => Date;
  refreshConfiguration?: () => Promise<void>;
  withMediaAssets?: (ids: string[], save: (versions: number[]) => Promise<ScheduledPost>) => Promise<ScheduledPost>;
}
const safeFailures = new Set(['UPSTREAM_RETRY_SAFE', 'MEDIA_UPLOAD_FAILED']);
const configurationFailures = new Set(['CREDENTIALS_UNAVAILABLE', 'MASTER_KEY_REQUIRED', 'CREDENTIAL_DECRYPT_FAILED']);
export const RETRY_DELAYS_MS = [60_000, 300_000, 900_000] as const;

export class SchedulerService {
  readonly now: () => Date;
  readonly mode: Mode;
  private queue: ScheduleQueue | null = null;
  constructor(private readonly options: SchedulerOptions) {
    this.now = options.now ?? (() => new Date()); this.mode = options.mode;
  }
  attachQueue(queue: ScheduleQueue): void { this.queue = queue; }
  async list(): Promise<ScheduledPost[]> { return this.options.store.list(this.mode); }
  async getByKey(key: string): Promise<ScheduledPost | null> {
    const row = await this.options.store.getByKey(key);
    return row?.mode === this.mode ? row : null;
  }

  async schedule(input: ScheduleInput): Promise<{ scheduled: ScheduledPost; queued: boolean }> {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(input.idempotencyKey)) throw new DomainError('INVALID_IDEMPOTENCY_KEY', 422, 'Invalid schedule idempotency key');
    const scheduledAt = new Date(input.scheduledAt);
    if (!Number.isFinite(scheduledAt.getTime())) throw new DomainError('INVALID_SCHEDULE_TIME', 422, '排期时间无效');
    const mediaIds = input.mediaIds ?? [];
    if (mediaIds.length > 4 || new Set(mediaIds).size !== mediaIds.length || (input.mediaVersions && input.mediaVersions.length !== mediaIds.length)) throw new DomainError('INVALID_MEDIA', 422, 'Invalid scheduled media');
    const normalized = { mode: this.mode, content: input.content.trim(), allowUrl: input.allowUrl, splitUrlToReply: input.splitUrlToReply, mediaIds, mediaVersions: input.mediaVersions ?? null, scheduledAt: scheduledAt.toISOString() };
    const requestHash = createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
    return this.options.cache.withLock(`schedule-create:${input.idempotencyKey}`, async () => {
      const existing = await this.options.store.getByKey(input.idempotencyKey);
      if (existing) {
        if (existing.requestHash !== requestHash) throw new DomainError('IDEMPOTENCY_CONFLICT', 409, 'This scheduling key belongs to a different request');
        return { scheduled: existing, queued: await this.tryEnqueue(existing) };
      }
      if (scheduledAt.getTime() <= this.now().getTime()) throw new DomainError('INVALID_SCHEDULE_TIME', 422, '排期时间必须晚于当前时间');
      preparePublish(input);
      const save = async (versions: number[]) => {
        if (input.mediaVersions && input.mediaVersions.some((version, index) => version !== versions[index])) throw new DomainError('MEDIA_CHANGED', 409, '媒体已修改，请重新确认排期');
        const now = this.now().toISOString();
        const row: ScheduledPost = {
          id: randomUUID(), mode: this.mode, content: input.content.trim(), allowUrl: input.allowUrl,
          splitUrlToReply: input.splitUrlToReply, mediaIds, mediaVersions: versions,
          idempotencyKey: input.idempotencyKey, requestHash, scheduledAt: scheduledAt.toISOString(),
          status: 'scheduled', attempts: 0, nextAttemptAt: null, publishedTaskId: null, error: null,
          createdAt: now, updatedAt: now,
          ...(input.sourcePosts?.length ? { sourcePosts: structuredClone(input.sourcePosts.slice(0, 8)) } : {}),
        };
        const stored = await this.options.store.create(row);
        if (stored.requestHash !== requestHash) throw new DomainError('IDEMPOTENCY_CONFLICT', 409, 'This scheduling key belongs to a different request');
        return stored;
      };
      if (mediaIds.length && !this.options.withMediaAssets) throw new DomainError('MEDIA_UNAVAILABLE', 503, '媒体服务暂不可用');
      const scheduled = this.options.withMediaAssets ? await this.options.withMediaAssets(mediaIds, save) : await save([]);
      return { scheduled, queued: await this.tryEnqueue(scheduled) };
    });
  }

  async cancel(id: string): Promise<ScheduledPost> {
    const row = await this.options.store.get(id, this.mode);
    if (!row) throw new DomainError('NOT_FOUND', 404, '排期不存在');
    const cancelled = await this.options.store.cancel(id, this.mode, this.now().toISOString());
    if (!cancelled) throw new DomainError('SCHEDULE_NOT_CANCELLABLE', 409, '当前排期已执行或结束，无法取消');
    await this.queue?.remove(id).catch(() => undefined);
    return cancelled;
  }

  private async tryEnqueue(row: ScheduledPost): Promise<boolean> {
    if (!this.queue || !['scheduled', 'blocked', 'running'].includes(row.status)) return false;
    try {
      await this.queue.enqueue(row);
      if (row.error === 'QUEUE_UNAVAILABLE') {
        row.error = null; row.updatedAt = this.now().toISOString(); await this.options.store.update(row, row.status);
      }
      return true;
    } catch {
      if (row.status === 'scheduled') { row.error = 'QUEUE_UNAVAILABLE'; row.updatedAt = this.now().toISOString(); await this.options.store.update(row, 'scheduled'); }
      return false;
    }
  }

  async reconcile(): Promise<number> {
    await this.options.refreshConfiguration?.();
    const summary = await this.options.budget.summary();
    const available = this.mode === 'mock' || summary.spentMicros + summary.reservedMicros < this.options.budget.monthlyLimitMicros;
    let queued = 0;
    for (const row of await this.list()) {
      if (!['scheduled', 'blocked', 'running'].includes(row.status)) continue;
      if (row.status === 'blocked' && row.error === 'BUDGET_EXCEEDED') {
        if (!available) continue;
        row.nextAttemptAt = this.now().toISOString(); row.updatedAt = row.nextAttemptAt;
        if (!await this.options.store.update(row, 'blocked')) continue;
      }
      if (await this.tryEnqueue(row)) queued += 1;
    }
    return queued;
  }

  async execute(id: string): Promise<ScheduledPost | null> {
    return this.options.cache.withLock(`schedule-execute:${this.mode}:${id}`, async () => {
      await this.options.refreshConfiguration?.();
      let row = await this.options.store.get(id, this.mode);
      if (!row || !['scheduled', 'blocked', 'running'].includes(row.status) || Date.parse(row.nextAttemptAt ?? row.scheduledAt) > this.now().getTime()) return row;
      if (row.status !== 'running') row = await this.options.store.claim(id, this.mode, this.now().toISOString());
      if (!row) return null;
      const input = { content: row.content, allowUrl: row.allowUrl, splitUrlToReply: row.splitUrlToReply, mediaIds: row.mediaIds, mediaVersions: row.mediaVersions, idempotencyKey: `scheduled-${row.id}` };
      try {
        const task = await (this.options.publish.retrySafe ? this.options.publish.retrySafe(input) : this.options.publish.publish(input));
        row.publishedTaskId = task.id;
        if (task.status === 'published') { row.status = 'completed'; row.error = null; }
        else if (task.status === 'failed') this.fail(row, task.errorMessage ?? 'PUBLISH_FAILED');
        else { row.status = 'uncertain'; row.error = task.errorMessage ?? 'PUBLISH_OUTCOME_UNKNOWN'; }
      } catch (error) {
        // Only typed, confirmed pre-write failures can be retried. An unexpected
        // exception may follow an upstream write and is treated conservatively.
        this.fail(row, error instanceof DomainError ? error.code : 'PUBLISH_OUTCOME_UNKNOWN');
      }
      row.updatedAt = this.now().toISOString();
      return await this.options.store.update(row, 'running') ? row : this.options.store.get(id, this.mode);
    });
  }

  private fail(row: ScheduledPost, code: string): void {
    row.error = code;
    if (code === 'BUDGET_EXCEEDED' || configurationFailures.has(code)) {
      row.status = 'blocked'; row.attempts = Math.max(0, row.attempts - 1);
      row.nextAttemptAt = new Date(this.now().getTime() + 60_000).toISOString();
    } else if (safeFailures.has(code) && row.attempts <= RETRY_DELAYS_MS.length) {
      row.status = 'scheduled'; row.nextAttemptAt = new Date(this.now().getTime() + RETRY_DELAYS_MS[Math.max(0, row.attempts - 1)]!).toISOString();
    } else if (code === 'PUBLISH_OUTCOME_UNKNOWN' || code === 'UPSTREAM_RESULT_UNKNOWN') {
      row.status = 'uncertain';
    } else { row.status = 'failed'; }
  }

  async pollKeywords(): Promise<{ fetched: number; paused: boolean }> {
    await this.options.refreshConfiguration?.();
    const summary = await this.options.budget.summary();
    const limit = this.options.budget.monthlyLimitMicros;
    const ratio = this.mode === 'mock' ? 0 : limit > 0 ? (summary.spentMicros + summary.reservedMicros) / limit : 1;
    if (ratio >= 1) return { fetched: 0, paused: true };
    let fetched = 0;
    for (const keyword of await this.options.keywords.list(this.mode)) {
      if (!keyword.isActive) continue;
      await this.options.cache.withLock(`keyword-poll:${this.mode}:${keyword.id}`, async () => {
        const current = (await this.options.keywords.list(this.mode)).find(row => row.id === keyword.id);
        if (!current?.isActive) return;
        const interval = current.cronIntervalMin * 60_000 * (ratio >= 0.7 ? 2 : 1);
        if (current.lastFetchedAt && this.now().getTime() - Date.parse(current.lastFetchedAt) < interval) return;
        try {
          const result = await this.options.feed.getPosts({ source: 'keyword', q: current.keyword, limit: 20, minLikes: current.minLikes, lang: current.lang || undefined, sortBy: 'score', excludeReplies: true, excludeRetweets: true, windowHours: 24, woeid: 1, forceRefresh: false });
          if (!result.meta.stale) { await this.options.keywords.markFetched(current.id, this.now().toISOString(), this.mode); fetched += 1; }
        } catch { /* FeedService already records costs and enforces failure cooldown. */ }
      });
    }
    return { fetched, paused: false };
  }
}
