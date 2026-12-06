import {
  validatePreferences,
  type Bookmark, type BookmarkStore, type Draft, type DraftInput, type DraftStore,
  type Mode, type PreferencesStore, type UserPreferences,
} from '@x-pulse/core';
import { PrismaClient, Prisma } from './generated/prisma/client.js';

function mode(value: string): Mode {
  if (value !== 'mock' && value !== 'live') throw new Error('Invalid stored mode');
  return value;
}
function bookmark(row: Prisma.BookmarkedPostGetPayload<object>): Bookmark {
  return { id: row.id, mode: mode(row.mode), post: row.snapshotData as unknown as Bookmark['post'], note: row.note, createdAt: row.createdAt.toISOString() };
}
function draft(row: Prisma.DraftGetPayload<object>): Draft {
  return { ...row, mediaIds: row.mediaIds as string[], mode: mode(row.mode), createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

export class PrismaBookmarks implements BookmarkStore {
  constructor(private readonly prisma: PrismaClient) {}
  async list(currentMode: Mode): Promise<Bookmark[]> {
    return (await this.prisma.bookmarkedPost.findMany({ where: { mode: currentMode }, orderBy: { createdAt: 'desc' } })).map(bookmark);
  }
  async save(currentMode: Mode, input: Parameters<BookmarkStore['save']>[1]): Promise<Bookmark> {
    const data = { snapshotData: input.post as unknown as Prisma.InputJsonValue, note: input.note };
    return bookmark(await this.prisma.bookmarkedPost.upsert({
      where: { mode_tweetId: { mode: currentMode, tweetId: input.post.id } },
      create: { mode: currentMode, tweetId: input.post.id, ...data }, update: data,
    }));
  }
  async delete(currentMode: Mode, id: string): Promise<boolean> {
    return (await this.prisma.bookmarkedPost.deleteMany({ where: { id, mode: currentMode } })).count > 0;
  }
}

export class PrismaDrafts implements DraftStore {
  constructor(private readonly prisma: PrismaClient) {}
  async list(currentMode: Mode): Promise<Draft[]> {
    return (await this.prisma.draft.findMany({ where: { mode: currentMode }, orderBy: { updatedAt: 'desc' } })).map(draft);
  }
  async create(currentMode: Mode, input: DraftInput): Promise<Draft> {
    return draft(await this.prisma.draft.create({ data: { mode: currentMode, ...input, mediaIds: input.mediaIds ?? [] } }));
  }
  async update(currentMode: Mode, id: string, input: DraftInput): Promise<Draft | null> {
    return this.prisma.$transaction(async tx => {
      const result = await tx.draft.updateMany({ where: { id, mode: currentMode }, data: { ...input, mediaIds: input.mediaIds ?? [], updatedAt: new Date() } });
      if (!result.count) return null;
      const row = await tx.draft.findUnique({ where: { id } });
      return row ? draft(row) : null;
    });
  }
  async delete(currentMode: Mode, id: string): Promise<boolean> {
    return (await this.prisma.draft.deleteMany({ where: { id, mode: currentMode } })).count > 0;
  }
}

export class PrismaPreferences implements PreferencesStore {
  constructor(private readonly prisma: PrismaClient, private readonly keyPrefix = 'preferences:') {}
  async get(currentMode: Mode): Promise<UserPreferences | null> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: `${this.keyPrefix}${currentMode}` } });
    if (!row) return null;
    if (row.isSecret) throw new Error('Preferences cannot be secret settings');
    return validatePreferences(JSON.parse(row.valueEncrypted) as UserPreferences);
  }
  async update(currentMode: Mode, patch: Partial<UserPreferences>, defaults: UserPreferences): Promise<UserPreferences> {
    const key = `${this.keyPrefix}${currentMode}`;
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const existing = await tx.systemSetting.findUnique({ where: { key } });
      if (existing?.isSecret) throw new Error('Preferences cannot replace secret settings');
      const current = existing ? validatePreferences(JSON.parse(existing.valueEncrypted) as UserPreferences) : validatePreferences(defaults);
      const preferences = validatePreferences({ ...current, ...patch });
      const valueEncrypted = JSON.stringify(preferences);
      await tx.systemSetting.upsert({ where: { key }, create: { key, valueEncrypted, isSecret: false }, update: { valueEncrypted, isSecret: false } });
      return preferences;
    });
  }
}
