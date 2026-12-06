import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { MockReadAdapter, type UserPreferences } from '@x-pulse/core';
import { createDatabaseClient, PrismaBookmarks, PrismaDrafts, PrismaPreferences } from './index.js';

const databaseUrl = process.env.DATABASE_URL ?? 'postgresql://xpulse:xpulse_dev@127.0.0.1:15432/xpulse?schema=public';
const prisma = createDatabaseClient(databaseUrl);
const namespace = `product-test:${randomUUID()}:`;
const bookmarkIds: string[] = [];
const draftIds: string[] = [];
const defaults: UserPreferences = { cacheTtlSeconds: 900, monthlyBudgetUsd: 10, defaultWoeid: 1 };

afterAll(async () => {
  try {
    await prisma.bookmarkedPost.deleteMany({ where: { id: { in: bookmarkIds } } });
    await prisma.draft.deleteMany({ where: { id: { in: draftIds } } });
    await prisma.systemSetting.deleteMany({ where: { key: { startsWith: namespace } } });
  } finally { await prisma.$disconnect(); }
});

describe('durable product data', () => {
  it('restores bookmarks through a new connection and isolates modes', async () => {
    const posts = await new MockReadAdapter().search({ source: 'global', limit: 20, minLikes: 100, sortBy: 'score', excludeReplies: true, excludeRetweets: true, windowHours: 24, woeid: 1, forceRefresh: false });
    const post = { ...posts.posts[0]!, id: namespace };
    const bookmarks = new PrismaBookmarks(prisma);
    const first = await bookmarks.save('mock', { post, note: 'Persisted note' });
    bookmarkIds.push(first.id);
    const live = await bookmarks.save('live', { post, note: 'Live note' });
    bookmarkIds.push(live.id);
    expect(live.id).not.toBe(first.id);
    expect((await bookmarks.save('mock', { post, note: 'Edited note' })).id).toBe(first.id);
    const repeated = await Promise.all(Array.from({ length: 8 }, () => bookmarks.save('mock', { post, note: 'Edited note' })));
    expect(new Set(repeated.map(row => row.id))).toEqual(new Set([first.id]));
    const second = createDatabaseClient(databaseUrl);
    try {
      expect((await new PrismaBookmarks(second).list('mock')).find(row => row.id === first.id)).toMatchObject({ post, note: 'Edited note', mode: 'mock' });
      expect((await new PrismaBookmarks(second).list('live')).some(row => row.id === first.id)).toBe(false);
      expect(await new PrismaBookmarks(second).delete('live', first.id)).toBe(false);
    } finally { await second.$disconnect(); }
  });
  it('keeps editable unfinished drafts separate from publish tasks', async () => {
    const drafts = new PrismaDrafts(prisma);
    const first = await drafts.create('mock', { content: '', allowUrl: false, splitUrlToReply: false });
    draftIds.push(first.id);
    expect(await drafts.update('live', first.id, { content: 'wrong mode', allowUrl: true, splitUrlToReply: false })).toBeNull();
    expect(await drafts.delete('live', first.id)).toBe(false);
    const updated = await drafts.update('mock', first.id, { content: 'Unfinished https://example.com', allowUrl: false, splitUrlToReply: true });
    const second = createDatabaseClient(databaseUrl);
    try { expect((await new PrismaDrafts(second).list('mock')).find(row => row.id === first.id)).toEqual(updated); }
    finally { await second.$disconnect(); }
    expect(await drafts.delete('mock', first.id)).toBe(true);
  });
  it('atomically merges preference patches across connections and restores values', async () => {
    const first = new PrismaPreferences(prisma, namespace);
    const secondClient = createDatabaseClient(databaseUrl);
    try {
      const second = new PrismaPreferences(secondClient, namespace);
      await Promise.all([
        first.update('mock', { cacheTtlSeconds: 300 }, defaults),
        second.update('mock', { monthlyBudgetUsd: 1.234567 }, defaults),
      ]);
      expect(await first.get('mock')).toEqual({ cacheTtlSeconds: 300, monthlyBudgetUsd: 1.234567, defaultWoeid: 1 });
      expect(await second.get('mock')).toEqual(await first.get('mock'));
      expect(await first.get('live')).toBeNull();
      await expect(first.update('mock', { monthlyBudgetUsd: -1 }, defaults)).rejects.toThrow('Invalid user preferences');
      expect((await first.get('mock'))?.monthlyBudgetUsd).toBe(1.234567);
    } finally { await secondClient.$disconnect(); }
  });
});
