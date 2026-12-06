import type { Mode } from './types.js';
import type { ScheduledPost, ScheduledStore, ScheduleStatus } from './scheduling-types.js';

export class MemoryScheduledPosts implements ScheduledStore {
  private readonly rows = new Map<string, ScheduledPost>();
  async list(mode: Mode) { return structuredClone([...this.rows.values()].filter(row => row.mode === mode).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))); }
  async get(id: string, mode: Mode) { const row = this.rows.get(id); return structuredClone(row?.mode === mode ? row : null); }
  async getByKey(key: string) { return structuredClone([...this.rows.values()].find(row => row.idempotencyKey === key) ?? null); }
  async create(post: ScheduledPost) {
    const existing = [...this.rows.values()].find(row => row.idempotencyKey === post.idempotencyKey);
    if (existing) return structuredClone(existing);
    this.rows.set(post.id, structuredClone(post));
    return structuredClone(post);
  }
  async claim(id: string, mode: Mode, now: string) {
    const row = this.rows.get(id);
    if (!row || row.mode !== mode || !['scheduled', 'blocked'].includes(row.status) || Date.parse(row.nextAttemptAt ?? row.scheduledAt) > Date.parse(now)) return null;
    row.status = 'running'; row.attempts += 1; row.updatedAt = now;
    return structuredClone(row);
  }
  async update(post: ScheduledPost, expectedStatus?: ScheduleStatus) {
    const current = this.rows.get(post.id);
    if (!current || current.mode !== post.mode || (expectedStatus && current.status !== expectedStatus)) return false;
    this.rows.set(post.id, structuredClone(post));
    return true;
  }
  async cancel(id: string, mode: Mode, now: string) {
    const row = this.rows.get(id);
    if (!row || row.mode !== mode || !['scheduled', 'blocked'].includes(row.status)) return null;
    row.status = 'cancelled'; row.updatedAt = now;
    return structuredClone(row);
  }
}
