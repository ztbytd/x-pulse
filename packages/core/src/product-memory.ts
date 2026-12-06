import { randomUUID } from 'node:crypto';
import type { Mode } from './types.js';
import { validatePreferences, type Bookmark, type BookmarkStore, type Draft, type DraftInput, type DraftStore, type PreferencesStore, type UserPreferences } from './product-types.js';

export class MemoryBookmarks implements BookmarkStore {
  private readonly rows = new Map<string, Bookmark>();
  async list(mode: Mode) {
    return structuredClone([...this.rows.values()].filter(row => row.mode === mode).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }
  async save(mode: Mode, input: Parameters<BookmarkStore['save']>[1]): Promise<Bookmark> {
    const existing = [...this.rows.values()].find(row => row.mode === mode && row.post.id === input.post.id);
    const row: Bookmark = { id: existing?.id ?? randomUUID(), mode, ...structuredClone(input), createdAt: existing?.createdAt ?? new Date().toISOString() };
    this.rows.set(row.id, row);
    return structuredClone(row);
  }
  async delete(mode: Mode, id: string) {
    if (this.rows.get(id)?.mode !== mode) return false;
    return this.rows.delete(id);
  }
}

export class MemoryDrafts implements DraftStore {
  private readonly rows = new Map<string, Draft>();
  async list(mode: Mode) {
    return structuredClone([...this.rows.values()].filter(row => row.mode === mode).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  }
  async create(mode: Mode, input: DraftInput): Promise<Draft> {
    const date = new Date().toISOString();
    const row = { ...input, mediaIds: [...(input.mediaIds ?? [])], id: randomUUID(), mode, createdAt: date, updatedAt: date };
    this.rows.set(row.id, structuredClone(row));
    return structuredClone(row);
  }
  async update(mode: Mode, id: string, input: DraftInput): Promise<Draft | null> {
    const existing = this.rows.get(id);
    if (!existing || existing.mode !== mode) return null;
    const row = { ...existing, ...input, mediaIds: [...(input.mediaIds ?? [])], updatedAt: new Date().toISOString() };
    this.rows.set(id, structuredClone(row));
    return structuredClone(row);
  }
  async delete(mode: Mode, id: string) {
    if (this.rows.get(id)?.mode !== mode) return false;
    return this.rows.delete(id);
  }
}

export class MemoryPreferences implements PreferencesStore {
  private readonly rows = new Map<Mode, UserPreferences>();
  async get(mode: Mode) { return structuredClone(this.rows.get(mode) ?? null); }
  async update(mode: Mode, patch: Partial<UserPreferences>, defaults: UserPreferences): Promise<UserPreferences> {
    // Read/merge/write without an await makes concurrent in-process updates atomic.
    const row = validatePreferences({ ...(this.rows.get(mode) ?? defaults), ...patch });
    this.rows.set(mode, row);
    return structuredClone(row);
  }
}
