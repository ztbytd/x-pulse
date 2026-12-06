import { describe, expect, it, vi } from 'vitest';
import {
  BudgetGuard, MemoryAutomationStore, MemoryCache, MemoryLedger, MemorySecrets, MemoryTasks, PublishService,
  type AutoPlanInput, type ResearchSource, type WriteAdapter,
} from '@x-pulse/core';
import { AutomationGateway, ContentSettingsService, DEFAULT_AI_SETTINGS, DEFAULT_SEARCH_SETTINGS } from '../../gateway/src/automation.js';
import { AutomationService } from './automation.js';

const AI_COST = 20_000;
const SEARCH_COST = 750;
const WRITE_COST = 15_000;
const FLOW_READ_COST = AI_COST * 3 + SEARCH_COST;
const GOOD_TEXT = '这份报告把采集方法、测试条件和对照组写清楚了，结果也更容易核对。';
const BLOCKED_TEXT = '这份报告绝 对 赚 钱，值得继续跟进。';
const ARTICLE_BODY = 'The research team published a measurement report on 7 December 2026. The report explains the collection method, test conditions and comparison group, and provides the observed results for readers to verify.';

function planInput(overrides: Partial<AutoPlanInput> = {}): AutoPlanInput {
  return {
    name: '研究进展', keywords: ['研究', '开源'], prompt: '选择有明确资料的新进展，口语化说明具体观察。',
    enabled: true, dailyCount: 1, timezone: 'Asia/Shanghai', startDate: '2026-12-07', endDate: null,
    scheduleMode: 'fixed', fixedTimes: ['09:00'], windowStart: '09:00', windowEnd: '22:00', intervalMinutes: 180,
    minIntervalMinutes: 60, language: 'zh-CN', maxWeightedLength: 280, allowLinks: false, hashtags: [],
    forbiddenWords: ['绝对赚钱'], excludedKeywords: ['博彩'], forbiddenTopics: [], runMode: 'publish', recency: 'day',
    ...overrides,
  };
}

interface ModelContext {
  task: string;
  sources?: ResearchSource[];
  revisionFeedback?: string[];
  generated?: { sourceIds: string[]; text: string };
}

async function fixture(options: { texts?: string[]; limit?: number } = {}) {
  let date = new Date('2026-12-07T00:00:00Z');
  const now = () => date;
  const cache = new MemoryCache(), tasks = new MemoryTasks(), store = new MemoryAutomationStore();
  const ledger = new MemoryLedger();
  const budget = new BudgetGuard(ledger, { monthlyLimitMicros: options.limit ?? 1_000_000, mode: 'live', now });
  const settings = new ContentSettingsService({ store: new MemorySecrets(), masterKey: 'ab'.repeat(32) });
  await settings.saveAi({
    baseUrl: 'https://models.example.test/v1', model: 'fixture-model', apiKey: 'fixture-ai-secret-1234',
    systemPrompt: DEFAULT_AI_SETTINGS.systemPrompt, temperature: 0.7, maxOutputTokens: 1024, estimatedCostMicros: AI_COST,
  });
  await settings.saveSearch({
    provider: 'deepseek', maxResults: 5, baseUrl: DEFAULT_SEARCH_SETTINGS.providers.deepseek.baseUrl,
    apiKey: 'fixture-search-secret-5678', estimatedCostMicros: SEARCH_COST,
  });
  const operations: string[] = [];
  const contexts: ModelContext[] = [];
  let generations = 0;
  // All provider traffic terminates here. No native fetch or paid provider is used.
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(init?.redirect).toBe('error');
    const body = JSON.parse(String(init?.body));
    if (url.href === 'https://api.deepseek.com/v1/tools/search') {
      operations.push('search');
      expect(body).toMatchObject({ need_content: true, count: 5 });
      expect(body.query).toContain('研究 报告 测试条件');
      return Response.json({ results: [{ title: '公开测量报告', url: 'https://research.example.org/report', content: ARTICLE_BODY, date: '2026-12-06T23:00:00Z' }] });
    }
    expect(url.href).toBe('https://models.example.test/v1/chat/completions');
    const context = JSON.parse(body.messages.at(-1).content) as ModelContext;
    operations.push(context.task); contexts.push(context);
    let result: unknown;
    if (context.task === 'plan_search') result = { queries: ['研究 报告 测试条件'] };
    else if (context.task === 'generate_post') {
      const texts = options.texts ?? [GOOD_TEXT];
      result = { text: texts[Math.min(generations++, texts.length - 1)], topic: '公开报告的可核对条件', sourceIds: context.sources!.map(source => source.id), skipReason: null };
    } else {
      expect(context.task).toBe('review_post');
      expect(context.generated?.sourceIds).toEqual(['source-1']);
      result = { approved: true, reasons: [] };
    }
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] });
  });
  const engine = new AutomationGateway({ settings, budget, mode: 'live', fetcher, now });
  const writer: WriteAdapter = {
    mode: 'live', textCostMicros: WRITE_COST, urlCostMicros: 200_000,
    ensureReady: vi.fn(async () => {}), publish: vi.fn(async () => ({ id: 'fixture-published-post' })),
  };
  const publish = new PublishService({ writer, cache, tasks, budget, now });
  const service = new AutomationService({ store, cache, tasks, engine, publish, mode: 'live', now });
  return { service, store, cache, tasks, engine, publish, writer, budget, operations, contexts, fetcher, now, at: (value: string) => { date = new Date(value); } };
}

describe('automation gateway, scheduler and publication integration', () => {
  it('charges the shared budget for a trial and a complete scheduled flow, publishing exactly once at its slot', async () => {
    const f = await fixture();
    const plan = await f.service.savePlan(planInput());
    expect(f.fetcher).not.toHaveBeenCalled();

    const trial = await f.service.trial(plan.id);
    expect(trial).toMatchObject({ status: 'draft', content: GOOD_TEXT, sourceIds: ['source-1'], attempts: 1 });
    expect(trial.day).toMatch(/^trial:/);
    expect(f.operations).toEqual(['plan_search', 'search', 'generate_post', 'review_post']);
    expect(f.writer.publish).not.toHaveBeenCalled();
    expect(await f.tasks.list('live')).toHaveLength(0);
    expect(await f.budget.summary()).toMatchObject({ spentMicros: FLOW_READ_COST, readMicros: FLOW_READ_COST, writeMicros: 0, reservedMicros: 0, requests: 4 });

    await f.service.tick();
    expect(f.fetcher).toHaveBeenCalledTimes(4);
    expect(await f.service.ensureDay(plan.id)).toHaveLength(1);
    f.at('2026-12-07T00:50:00Z');
    await f.service.tick();
    const [ready] = await f.service.listRuns({ planId: plan.id, day: '2026-12-07' });
    expect(ready).toMatchObject({ status: 'ready', content: GOOD_TEXT, sourceIds: ['source-1'] });
    expect(ready!.checks).toContain('AI 内容复核通过');
    expect(f.writer.publish).not.toHaveBeenCalled();
    expect(f.operations).toEqual(['plan_search', 'search', 'generate_post', 'review_post', 'plan_search', 'search', 'generate_post', 'review_post']);

    f.at('2026-12-07T01:00:00Z');
    const secondWorker = new AutomationService({ store: f.store, cache: f.cache, tasks: f.tasks, engine: f.engine, publish: f.publish, mode: 'live', now: f.now });
    await Promise.all([f.service.tick(), secondWorker.tick()]);
    await f.service.tick();
    expect(f.writer.publish).toHaveBeenCalledExactlyOnceWith(GOOD_TEXT);
    expect(f.fetcher).toHaveBeenCalledTimes(8);
    expect(await f.store.getRun(ready!.id, 'live')).toMatchObject({ status: 'published', publishedTweetId: 'fixture-published-post' });
    expect(await f.tasks.list('live')).toMatchObject([{ idempotencyKey: `auto-run-${ready!.id}`, status: 'published', content: GOOD_TEXT }]);
    expect(await f.budget.summary()).toMatchObject({ spentMicros: FLOW_READ_COST * 2 + WRITE_COST, readMicros: FLOW_READ_COST * 2, writeMicros: WRITE_COST, reservedMicros: 0, requests: 9 });
    const records = await f.budget.records();
    expect(records.every(record => record.status === 'charged')).toBe(true);
    expect(records.filter(record => record.provider === 'ai_model')).toHaveLength(6);
    expect(records.filter(record => record.provider === 'deepseek_search')).toHaveLength(2);
    expect(records.filter(record => record.provider === 'x_official')).toHaveLength(1);
  });

  it('passes local forbidden-word feedback to the real gateway rewrite before an independent review', async () => {
    const f = await fixture({ texts: [BLOCKED_TEXT, GOOD_TEXT] });
    const plan = await f.service.savePlan(planInput({ enabled: false }));
    const trial = await f.service.trial(plan.id);
    expect(trial).toMatchObject({ status: 'draft', attempts: 2, content: GOOD_TEXT });
    expect(f.operations).toEqual(['plan_search', 'search', 'generate_post', 'generate_post', 'review_post']);
    const drafts = f.contexts.filter(context => context.task === 'generate_post');
    expect(drafts[0]!.revisionFeedback).toEqual([]);
    expect(drafts[1]!.revisionFeedback).toContain('正文命中禁词或排除关键词。');
    expect(f.contexts.find(context => context.task === 'review_post')!.generated?.text).toBe(GOOD_TEXT);
    expect(f.writer.publish).not.toHaveBeenCalled();
    expect(await f.budget.summary()).toMatchObject({ spentMicros: AI_COST * 4 + SEARCH_COST, writeMicros: 0, reservedMicros: 0, requests: 5 });
  });

  it('stops after three forbidden drafts without reviewing or publishing them', async () => {
    const f = await fixture({ texts: [BLOCKED_TEXT] });
    const plan = await f.service.savePlan(planInput());
    f.at('2026-12-07T00:50:00Z');
    await f.service.tick();
    const [run] = await f.service.listRuns({ planId: plan.id, day: '2026-12-07' });
    expect(run).toMatchObject({ status: 'skipped', attempts: 3, content: '' });
    expect(run!.reason).toContain('重写后仍未通过检查');
    expect(run!.checks).toContain('正文命中禁词或排除关键词。');
    expect(f.operations).toEqual(['plan_search', 'search', 'generate_post', 'generate_post', 'generate_post']);
    f.at('2026-12-07T01:00:00Z'); await f.service.tick();
    expect(f.fetcher).toHaveBeenCalledTimes(5);
    expect(f.writer.publish).not.toHaveBeenCalled();
    expect(await f.tasks.list('live')).toHaveLength(0);
    expect(await f.budget.summary()).toMatchObject({ spentMicros: AI_COST * 4 + SEARCH_COST, writeMicros: 0, reservedMicros: 0, requests: 5 });
  });

  it('halts before review when the same total budget cannot fund the next call', async () => {
    const f = await fixture({ limit: FLOW_READ_COST - 1 });
    const plan = await f.service.savePlan(planInput());
    const trial = await f.service.trial(plan.id);
    expect(trial).toMatchObject({ status: 'failed', attempts: 1, reason: '现有总预算不足，本次未继续执行。' });
    expect(f.operations).toEqual(['plan_search', 'search', 'generate_post']);
    expect(f.writer.publish).not.toHaveBeenCalled();
    expect(await f.tasks.list('live')).toHaveLength(0);
    expect(await f.budget.summary()).toMatchObject({ spentMicros: AI_COST * 2 + SEARCH_COST, writeMicros: 0, reservedMicros: 0, requests: 3 });
  });
});
