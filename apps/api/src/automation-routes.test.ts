import { describe, expect, it, vi } from 'vitest';
import { hashSync } from 'bcryptjs';
import {
  BudgetGuard, FeedService, PublishService, MockReadAdapter, MockWriteAdapter,
  MemoryAutomationStore, MemoryCache, MemoryLedger, MemoryTasks, MemorySnapshots, MemoryKeywords, MemorySecrets, MemoryScheduledPosts,
  type AutoPlanInput, type AutomationContentEngine,
} from '@x-pulse/core';
import { AutomationService, SchedulerService } from '@x-pulse/scheduler';
import { ContentSettingsService } from '@x-pulse/gateway';
import { buildApp } from './app.js';

const origin = 'http://localhost:3000';
const token = 'automation-api-machine-token-'.repeat(2);
const headers = { authorization: `Bearer ${token}` };
const planInput: AutoPlanInput = {
  name: '开发观察', keywords: ['开源工具', '软件开发'], prompt: '用自然口语分享一个有依据的观察。', enabled: false,
  dailyCount: 3, timezone: 'Asia/Shanghai', startDate: '2026-12-07', endDate: null,
  scheduleMode: 'fixed', fixedTimes: ['09:00', '14:00', '20:00'], windowStart: '09:00', windowEnd: '21:00', intervalMinutes: 240, minIntervalMinutes: 60,
  language: 'zh-CN', maxWeightedLength: 280, allowLinks: false, hashtags: [], forbiddenWords: ['保证收益'], excludedKeywords: [], forbiddenTopics: [], runMode: 'publish', recency: 'week',
};
function setup() {
  const cache = new MemoryCache(), tasks = new MemoryTasks();
  const budget = new BudgetGuard(new MemoryLedger(), { monthlyLimitMicros: 10_000_000 });
  const feed = new FeedService({ reader: new MockReadAdapter(), cache, snapshots: new MemorySnapshots(), budget, cacheTtlSeconds: 900 });
  const publish = new PublishService({ writer: new MockWriteAdapter(), cache, tasks, budget });
  const publishSpy = vi.spyOn(publish, 'publish');
  const source = { id: 'source-1', title: '工具更新说明', url: 'https://example.com/release', publishedAt: '2026-12-06T22:00:00.000Z', content: '这个版本改进了构建缓存和增量编译。团队给出了复现步骤，并记录了测试环境。判断改动效果时需要比较相同项目、相同机器上的结果。'.repeat(4) };
  const engine: AutomationContentEngine = {
    ensureReady: vi.fn(async () => {}), search: vi.fn(async () => [source]),
    generate: vi.fn(async () => ({ text: '看了这次工具更新，最有用的还是构建缓存。跑一遍自己的项目，再对比相同环境里的耗时，结果会更有说服力。', topic: '构建缓存更新', sourceIds: [source.id], skipReason: null })),
    review: vi.fn(async () => ({ approved: true, reasons: [] })),
  };
  const now = () => new Date('2026-12-07T00:00:00.000Z');
  const scheduler = new SchedulerService({ store: new MemoryScheduledPosts(), publish, feed, keywords: new MemoryKeywords(), budget, cache, mode: 'mock', now });
  const service = new AutomationService({ store: new MemoryAutomationStore(), engine, publish, tasks, cache, mode: 'mock', now, scheduler });
  const settings = new ContentSettingsService({ store: new MemorySecrets(), masterKey: '11'.repeat(32) });
  const gateway = { models: vi.fn(async () => ['test-model']), testAi: vi.fn(async () => ({ text: '连接正常' })), testSearch: vi.fn(async () => ({ sources: [source] })) };
  const app = buildApp({ feed, publish, tasks, budget, keywords: new MemoryKeywords(), mode: 'mock', adminToken: token, authCache: cache,
    auth: { username: 'owner', passwordHash: hashSync('test-password', 4), sessionSecret: 'automation-api-session-secret-'.repeat(2), secureCookies: false, allowedOrigins: [origin], demoAvailable: false },
    automation: { service, settings, gateway },
  });
  return { app, engine, publishSpy, gateway, scheduler };
}

describe('automation workspace routes', () => {
  it('generates paused review candidates without scheduling, then confirms exactly one durable schedule', async () => {
    const { app, scheduler, publishSpy, engine } = setup();
    try {
      const created = await app.inject({ method: 'POST', url: '/api/v1/automation/plans', headers, payload: { ...planInput, dailyCount: 1, fixedTimes: ['09:00'], runMode: 'review' } });
      expect(created.statusCode).toBe(201);
      const planId = created.json().plan.id;
      expect((await app.inject({ method: 'POST', url: `/api/v1/automation/plans/${planId}/generate-day`, payload: {} })).statusCode).toBe(401);
      const generated = await app.inject({ method: 'POST', url: `/api/v1/automation/plans/${planId}/generate-day`, headers, payload: { day: '2026-12-07' } });
      expect(generated.statusCode).toBe(200);
      const run = generated.json().runs[0];
      expect(run.status).toBe('draft');
      expect(await scheduler.list()).toEqual([]);
      expect(publishSpy).not.toHaveBeenCalled();
      const path = `/api/v1/automation/runs/${run.id}/approve`;
      const invalid = await app.inject({ method: 'POST', url: path, headers, payload: { scheduledAt: '2026-12-08T02:00:00Z' } });
      expect(invalid.statusCode).toBe(422);
      expect((await app.inject({ method: 'POST', url: path, headers, payload: { content: '保证收益' } })).statusCode).toBe(422);
      expect(await scheduler.list()).toEqual([]);
      const edited = { content: '构建缓存有没有用，拿自己的项目跑一遍就知道。记下同一台机器上的冷启动和第二次编译耗时，比看介绍直观得多。', scheduledAt: '2026-12-07T02:00:00Z' };
      const responses = await Promise.all(Array.from({ length: 3 }, () => app.inject({ method: 'POST', url: path, headers, payload: edited })));
      expect(responses.map(response => response.statusCode)).toEqual([200, 200, 200]);
      expect(new Set(responses.map(response => response.json().scheduled.id)).size).toBe(1);
      expect(responses[0]!.json().run).toMatchObject({ status: 'queued', content: edited.content, queuedScheduleId: responses[0]!.json().scheduled.id });
      expect(responses[0]!.json().run.checks).toContain('人工编辑并确认');
      expect(await scheduler.list()).toHaveLength(1);
      expect(engine.review).toHaveBeenCalledTimes(1);
      expect(publishSpy).not.toHaveBeenCalled();
      expect((await app.inject({ method: 'POST', url: path, headers, payload: { content: '另一份正文' } })).statusCode).toBe(409);
      await app.inject({ method: 'DELETE', url: `/api/v1/automation/plans/${planId}`, headers });
      expect((await scheduler.list())[0]?.status).toBe('scheduled');
    } finally { await app.close(); }
  });
  it('protects plans and paid trial endpoints with authentication and same-origin checks', async () => {
    const { app, engine } = setup();
    try {
      expect((await app.inject('/api/v1/automation/plans')).statusCode).toBe(401);
      const created = await app.inject({ method: 'POST', url: '/api/v1/automation/plans', headers, payload: planInput });
      const id = created.json().plan.id;
      const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin }, payload: { username: 'owner', password: 'test-password' } });
      const cookie = login.headers['set-cookie']!.toString().split(';')[0]!;
      expect((await app.inject({ method: 'POST', url: `/api/v1/automation/plans/${id}/trial`, headers: { cookie, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, payload: {} })).statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: `/api/v1/automation/plans/${id}/generate-day`, headers: { cookie, origin: 'https://evil.example' }, payload: {} })).statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: '/api/v1/automation/runs/12345678-1234-4234-8234-123456789abc/approve', headers: { cookie, origin: 'https://evil.example' }, payload: {} })).statusCode).toBe(403);
      expect(engine.search).not.toHaveBeenCalled();
      expect((await app.inject({ method: 'POST', url: '/api/v1/settings/search/test', headers: { cookie, origin: 'https://evil.example' }, payload: { query: '开发' } })).statusCode).toBe(403);
    } finally { await app.close(); }
  });
  it('persists a paused plan, pins its daily times, reschedules one slot, and trials without publishing', async () => {
    const { app, publishSpy } = setup();
    try {
      const created = await app.inject({ method: 'POST', url: '/api/v1/automation/plans', headers, payload: planInput });
      expect(created.statusCode).toBe(201);
      const id = created.json().plan.id;
      expect(created.json().plan.enabled).toBe(false);
      const preview = async () => (await app.inject({ method: 'POST', url: `/api/v1/automation/plans/${id}/preview-day`, headers, payload: { day: '2026-12-07' } })).json().runs;
      const first = await preview(), again = await preview();
      expect(first).toHaveLength(3);
      expect(again.map((run: { id: string }) => run.id)).toEqual(first.map((run: { id: string }) => run.id));
      const changed = await app.inject({ method: 'PATCH', url: `/api/v1/automation/runs/${first[0].id}`, headers, payload: { scheduledAt: '2026-12-07T02:00:00.000Z' } });
      expect(changed.statusCode).toBe(200);
      expect(changed.json().run.scheduledAt).toBe('2026-12-07T02:00:00.000Z');
      const trial = await app.inject({ method: 'POST', url: `/api/v1/automation/plans/${id}/trial`, headers, payload: {} });
      expect(trial.statusCode).toBe(200);
      expect(trial.json().run.status).toBe('draft');
      expect(trial.json().run.sources).toHaveLength(1);
      expect(publishSpy).not.toHaveBeenCalled();
      const skipped = await app.inject({ method: 'POST', url: `/api/v1/automation/runs/${first[1].id}/skip`, headers, payload: {} });
      expect(skipped.json().run.status).toBe('skipped');
      const removed = await app.inject({ method: 'DELETE', url: `/api/v1/automation/plans/${id}`, headers });
      expect(removed.json().plan.archived).toBe(true);
      expect((await app.inject({ url: '/api/v1/automation/plans', headers })).json().plans).toHaveLength(0);
    } finally { await app.close(); }
  });
  it('returns only masked configuration, retains blank keys, and keeps search provider keys separate', async () => {
    const { app, gateway } = setup();
    try {
      const initial = (await app.inject({ url: '/api/v1/settings/ai', headers })).json();
      const ai = { ...initial.settings, apiKey: 'fake-ai-secret-1234', model: '' };
      delete ai.configured; delete ai.apiKeySuffix;
      const saved = await app.inject({ method: 'PUT', url: '/api/v1/settings/ai', headers, payload: ai });
      expect(saved.statusCode).toBe(200);
      expect(saved.body).not.toContain('fake-ai-secret');
      expect(saved.json().settings.apiKeySuffix).toBe('1234');
      expect((await app.inject({ url: '/api/v1/settings/ai/models', headers })).json().models).toEqual(['test-model']);
      const retained = await app.inject({ method: 'PUT', url: '/api/v1/settings/ai', headers, payload: { ...ai, apiKey: '', model: 'test-model' } });
      expect(retained.json().settings.apiKeySuffix).toBe('1234');
      const search = (await app.inject({ url: '/api/v1/settings/search', headers })).json().settings;
      for (const provider of ['deepseek', 'tavily'] as const) {
        const config = search.providers[provider];
        const response = await app.inject({ method: 'PUT', url: '/api/v1/settings/search', headers, payload: { provider, maxResults: 5, baseUrl: config.baseUrl, estimatedCostMicros: config.estimatedCostMicros, apiKey: `fake-${provider}-key-4321` } });
        expect(response.statusCode).toBe(200);
        expect(response.body).not.toContain(`fake-${provider}-key`);
      }
      const statuses = (await app.inject({ url: '/api/v1/settings/search', headers })).json().settings;
      expect(statuses.providers.deepseek.configured).toBe(true);
      expect(statuses.providers.tavily.configured).toBe(true);
      expect(statuses.provider).toBe('tavily');
      const confirm = await app.inject({ method: 'DELETE', url: '/api/v1/settings/ai', headers, payload: { confirm: false } });
      expect(confirm.statusCode).toBe(422);
      const cleared = await app.inject({ method: 'DELETE', url: '/api/v1/settings/ai', headers, payload: { confirm: true } });
      expect(cleared.json().settings.configured).toBe(false);
      expect(gateway.testAi).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
});
