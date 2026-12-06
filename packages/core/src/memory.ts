import { randomUUID } from 'node:crypto';
import { assertMicros, DomainError } from './errors.js';
import type { BudgetSummary, CacheStore, KeywordStore, LedgerStore, Mode, PublishTask, Reservation, Snapshot, SnapshotStore, TaskStore, UsageRecord, WatchedKeyword } from './types.js';

export class MemoryCache implements CacheStore {
  private readonly values = new Map<string, { value: unknown; expiresAt: number }>();
  private readonly locks = new Map<string, Promise<void>>();

  async get<T>(key: string): Promise<T | null> {
    const item = this.values.get(key);
    if (!item) return null;
    if (item.expiresAt <= Date.now()) { this.values.delete(key); return null; }
    return structuredClone(item.value) as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) throw new DomainError('INVALID_TTL', 422, 'Cache TTL must be positive');
    this.values.set(key, { value: structuredClone(value), expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    this.locks.set(key, current);
    await previous;
    try { return await fn(); }
    finally {
      release();
      if (this.locks.get(key) === current) this.locks.delete(key);
    }
  }
}

export class MemoryLedger implements LedgerStore {
  private readonly entries = new Map<string, UsageRecord>();

  async reserve(input: Reservation): Promise<boolean> {
    assertMicros(input.amountMicros);
    assertMicros(input.limitMicros, 'limitMicros');
    const existing = this.entries.get(input.id);
    if (existing) {
      if (existing.operationKey !== input.operationKey || existing.reservedMicros !== input.amountMicros || existing.month !== input.month) {
        throw new DomainError('RESERVATION_CONFLICT', 409, 'Reservation ID is already used');
      }
      return true;
    }
    // No await between calculating the balance and inserting the reservation.
    const totals = this.summarize(input.month);
    if (input.amountMicros > 0 && totals.spentMicros + totals.reservedMicros + input.amountMicros > input.limitMicros) return false;
    this.entries.set(input.id, {
      id: input.id, month: input.month, kind: input.kind, provider: input.provider,
      operationKey: input.operationKey, reservedMicros: input.amountMicros,
      costMicros: 0, status: 'reserved', itemsCount: 0, cacheHit: false, createdAt: input.createdAt,
    });
    return true;
  }

  async settle(id: string, input: Parameters<LedgerStore['settle']>[1]): Promise<void> {
    assertMicros(input.costMicros, 'costMicros');
    const entry = this.entries.get(id);
    if (!entry) throw new DomainError('RESERVATION_NOT_FOUND', 404, 'Reservation was not found');
    if (!Number.isSafeInteger(input.itemsCount) || input.itemsCount < 0) throw new DomainError('INVALID_ITEM_COUNT', 422, 'itemsCount must be a non-negative safe integer');
    if (input.costMicros > entry.reservedMicros || (input.status === 'released' && input.costMicros !== 0)) {
      throw new DomainError('INVALID_SETTLEMENT', 422, 'Settlement must fit its reservation; released reservations must have zero cost');
    }
    const costMicros = input.status === 'released' ? 0 : input.status === 'uncertain' ? Math.max(entry.reservedMicros, input.costMicros) : input.costMicros;
    if (entry.status !== 'reserved') {
      if (entry.status === input.status && entry.costMicros === costMicros && entry.itemsCount === input.itemsCount && entry.httpStatus === input.httpStatus) return;
      throw new DomainError('SETTLEMENT_CONFLICT', 409, 'Reservation was already settled');
    }
    Object.assign(entry, { ...input, costMicros });
  }

  async recordCacheHit(month: string, createdAt: string): Promise<void> {
    const id = randomUUID();
    this.entries.set(id, { id, month, kind: 'read', provider: 'cache', operationKey: 'cache-hit', reservedMicros: 0, costMicros: 0, status: 'charged', itemsCount: 0, cacheHit: true, createdAt });
  }

  private summarize(month: string): BudgetSummary {
    const summary: BudgetSummary = { month, spentMicros: 0, reservedMicros: 0, readMicros: 0, writeMicros: 0, requests: 0, cacheHits: 0 };
    for (const entry of this.entries.values()) {
      if (entry.month !== month) continue;
      if (entry.cacheHit) { summary.cacheHits++; continue; }
      summary.requests++;
      if (entry.status === 'reserved') summary.reservedMicros += entry.reservedMicros;
      if (entry.status === 'charged' || entry.status === 'uncertain') {
        summary.spentMicros += entry.costMicros;
        if (entry.kind === 'write') summary.writeMicros += entry.costMicros;
        else summary.readMicros += entry.costMicros;
      }
    }
    return summary;
  }
  async summary(month: string) { return this.summarize(month); }
  async records(month: string) { return structuredClone([...this.entries.values()].filter((entry) => entry.month === month).sort((a, b) => b.createdAt.localeCompare(a.createdAt))); }
}

export class MemorySnapshots implements SnapshotStore {
  private readonly values = new Map<string, Snapshot>();
  async get(key: string) { return structuredClone(this.values.get(key) ?? null); }
  async save(snapshot: Snapshot) { this.values.set(snapshot.key, structuredClone(snapshot)); }
}

export class MemoryTasks implements TaskStore {
  private readonly values = new Map<string, PublishTask>();
  async getByKey(key: string) { return structuredClone(this.values.get(key) ?? null); }
  async create(task: PublishTask) {
    const existing = this.values.get(task.idempotencyKey);
    if (existing) return structuredClone(existing);
    this.values.set(task.idempotencyKey, structuredClone(task));
    return structuredClone(task);
  }
  async update(task: PublishTask) {
    const existing = this.values.get(task.idempotencyKey);
    if (!existing || existing.id !== task.id) throw new DomainError('TASK_NOT_FOUND', 404, 'Publish task was not found');
    this.values.set(task.idempotencyKey, structuredClone(task));
  }
  async list(mode?: Mode) { return structuredClone([...this.values.values()].filter((task) => mode === undefined || task.mode === mode).sort((a, b) => b.createdAt.localeCompare(a.createdAt))); }
}

export class MemoryKeywords implements KeywordStore {
  private readonly values = new Map<string, WatchedKeyword>();
  async list() { return structuredClone([...this.values.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))); }
  async create(input: Omit<WatchedKeyword, 'id' | 'createdAt'>) {
    const keyword = input.keyword.trim();
    const lang = input.lang.trim().toLowerCase();
    const existing = [...this.values.values()].find((item) => item.keyword === keyword && item.lang === lang);
    if (existing) throw new DomainError('KEYWORD_EXISTS', 409, 'This keyword and language are already monitored');
    const item = { ...input, keyword, lang, id: randomUUID(), createdAt: new Date().toISOString() };
    this.values.set(item.id, item);
    return structuredClone(item);
  }
  async delete(id: string) { return this.values.delete(id); }
}
