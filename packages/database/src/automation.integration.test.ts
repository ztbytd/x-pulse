import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AutoPlan, AutoRun, PublishTask } from '@x-pulse/core';
import { createDatabaseClient, PrismaAutomationStore, PrismaTasks } from './index.js';

const schema = 'autotest_' + randomBytes(12).toString('hex');
const baseUrl = process.env.DATABASE_URL ?? 'postgresql://xpulse:xpulse_dev@127.0.0.1:15432/xpulse?schema=public';
const administration = createDatabaseClient(baseUrl, { maxConnections: 1 });
const isolatedUrl = new URL(baseUrl); isolatedUrl.searchParams.set('schema', schema);
const client = createDatabaseClient(isolatedUrl.href, { maxConnections: 2 });
const store = new PrismaAutomationStore(client);
let created = false;

beforeAll(async () => {
  assert.match(schema, /^autotest_[a-f0-9]{24}$/);
  await administration.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`); created = true;
  const statements = ['202612060001_initial', '202612060002_publish_task_mode', '202612070001_automation'].flatMap(name => readFileSync(new URL(`../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8').split(';').map(sql => sql.trim()).filter(Boolean));
  await administration.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
    for (const statement of statements) await tx.$executeRawUnsafe(statement);
  });
});
afterAll(async () => {
  await client.$disconnect();
  try { if (created) { assert.match(schema, /^autotest_[a-f0-9]{24}$/); await administration.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`); } }
  finally { await administration.$disconnect(); }
});

function plan(): AutoPlan {
  const now = new Date().toISOString();
  return { id: randomUUID(), mode: 'mock', revision: 1, archived: false, name: 'Isolated automation test', keywords: ['AI'], prompt: '口语化表达', enabled: false, dailyCount: 1, timezone: 'Asia/Shanghai', startDate: '2026-12-07', endDate: null, scheduleMode: 'fixed', fixedTimes: ['10:00'], windowStart: '09:00', windowEnd: '22:00', intervalMinutes: 180, minIntervalMinutes: 60, language: 'zh-CN', maxWeightedLength: 280, allowLinks: false, hashtags: [], forbiddenWords: ['禁词'], excludedKeywords: [], forbiddenTopics: [], runMode: 'draft', recency: 'day', createdAt: now, updatedAt: now };
}
function run(parent: AutoPlan): AutoRun {
  const now = new Date().toISOString();
  return { id: randomUUID(), planId: parent.id, mode: parent.mode, day: '2026-12-07', slot: 0, planRevision: 1, scheduledAt: '2026-12-07T02:00:00.000Z', status: 'pending', content: '', topic: '', sources: [], sourceIds: [], checks: [], reason: null, publishedTaskId: null, publishedTweetId: null, attempts: 0, createdAt: now, updatedAt: now };
}

describe('durable automatic plans and run state', () => {
  it('restores configuration, source evidence and status through a separate client without crossing modes', async () => {
    const initial = plan(); expect(await store.savePlan(initial)).toBe(true);
    const row = run(initial); await store.createRun(row);
    const otherClient = createDatabaseClient(isolatedUrl.href, { maxConnections: 1 });
    const other = new PrismaAutomationStore(otherClient);
    try {
      expect(await other.getPlan(initial.id, 'mock')).toEqual(initial);
      expect(await other.getPlan(initial.id, 'live')).toBeNull();
      const updated: AutoRun = { ...row, status: 'draft', content: '一条保存的内容', sources: [{ id: 'source-1', title: '资料', url: 'https://example.org/story', content: '可复核的资料正文。', publishedAt: null }], sourceIds: ['source-1'], checks: ['检查通过'] };
      expect(await other.updateRun(updated, 'pending')).toBe(true);
      expect(await store.getRun(row.id, 'mock')).toEqual(updated);
      expect(await other.listRuns('live', { planId: initial.id })).toEqual([]);
    } finally { await otherClient.$disconnect(); }
  });
  it('arbitrates duplicate slots, revision changes and execution claims atomically', async () => {
    const initial = plan(); await store.savePlan(initial);
    const row = run(initial);
    const results = await Promise.all(Array.from({ length: 8 }, () => store.createRun({ ...row, id: randomUUID() })));
    expect(new Set(results.map(item => item.id)).size).toBe(1);
    const persisted = results[0]!;
    const claims = await Promise.all(Array.from({ length: 8 }, () => store.updateRun({ ...persisted, status: 'researching' }, 'pending')));
    expect(claims.filter(Boolean)).toHaveLength(1);
    const changes = await Promise.all([store.savePlan({ ...initial, revision: 2, prompt: 'revision-a' }, 1), store.savePlan({ ...initial, revision: 2, prompt: 'revision-b' }, 1)]);
    expect(changes.filter(Boolean)).toHaveLength(1);
    expect(await store.savePlan({ ...initial, revision: 3 }, 1)).toBe(false);
  });
  it('filters run status, revision and preparation deadline before applying the row limit', async () => {
    const initial = plan(); await store.savePlan(initial);
    const old = await store.createRun({ ...run(initial), status: 'publishing', planRevision: 1 });
    await store.createRun({ ...run(initial), id: randomUUID(), status: 'pending', planRevision: 2, scheduledAt: '2030-01-01T01:00:00Z' });
    expect(await store.listRuns('mock', { planId: initial.id, statuses: ['publishing'], limit: 1 })).toEqual([old]);
    expect(await store.listRuns('mock', { planId: initial.id, scheduledBefore: '2026-12-08T00:00:00Z', limit: 1 })).toEqual([old]);
    expect(await store.listRuns('mock', { planId: initial.id, planRevision: 1, limit: 1 })).toEqual([old]);
  });
  it('queries recent publication states before pagination without failed tasks hiding them', async () => {
    const tasks = new PrismaTasks(client), at = '2026-12-07T00:55:00.000Z';
    const task: PublishTask = { id: randomUUID(), mode: 'mock', idempotencyKey: randomUUID(), requestHash: 'query-test', content: 'A recently completed task created earlier.', replyContent: null, status: 'published', publishedTweetId: 'isolated-post', replyTweetId: null, estimatedCostMicros: 1, errorMessage: null, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: at };
    await tasks.create(task);
    await Promise.all(Array.from({ length: 101 }, () => tasks.create({ ...task, id: randomUUID(), idempotencyKey: randomUUID(), createdAt: at, status: 'failed', publishedTweetId: null })));
    expect((await tasks.list('mock')).every(row => row.status === 'failed')).toBe(true);
    expect(await tasks.list('mock', { statuses: ['published'], updatedSince: '2026-12-07T00:00:00Z', limit: 1 })).toEqual([task]);
    expect(await tasks.list('mock', { statuses: ['published'], since: '2026-12-07T00:00:00Z', limit: 1 })).toEqual([]);
  });
});
