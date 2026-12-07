import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { DomainError, MemoryAutomationStore, MemoryCache, MemoryTasks, type AutoPlan, type AutoPlanInput, type AutomationContentEngine, type AutomationPublisher, type Post, type PublishTask, type ScheduleInput, type ScheduledPost } from '@x-pulse/core';
import { AutomationService, automationDay, automationTimes, validateAutoPlan } from './automation.js';

function input(overrides: Partial<AutoPlanInput> = {}): AutoPlanInput {
  return { name: '内容计划', keywords: ['AI', '开源'], prompt: '关注新进展，用口语分享观察。', enabled: false, dailyCount: 3, timezone: 'Asia/Shanghai', startDate: '2026-12-07', endDate: null, scheduleMode: 'fixed', fixedTimes: ['09:00', '14:00', '20:00'], windowStart: '09:00', windowEnd: '22:00', intervalMinutes: 180, minIntervalMinutes: 60, language: 'zh-CN', maxWeightedLength: 280, allowLinks: false, hashtags: [], forbiddenWords: [], excludedKeywords: [], forbiddenTopics: [], runMode: 'publish', recency: 'day', ...overrides };
}
function setup() {
  let date = new Date('2026-12-07T00:00:00Z');
  const now = () => date;
  const store = new MemoryAutomationStore(), cache = new MemoryCache(), tasks = new MemoryTasks();
  const engine: AutomationContentEngine = {
    ensureReady: vi.fn(async () => {}),
    search: vi.fn(async ({ query }) => [{ id: 'upstream-1', title: query, url: 'https://sources.example.org/story', content: '公开资料给出了研究项目的新进展和具体测试条件。团队公布了实验方法、结果和下一阶段计划，内容能够供核对使用。', publishedAt: '2026-12-06T23:00:00Z' }]),
    generate: vi.fn(async ({ sources }) => ({ text: '这次公开资料给出了具体测试条件，后续可以继续观察实际结果。', topic: '项目新进展', sourceIds: sources.map(source => source.id), skipReason: null })),
    review: vi.fn(async () => ({ approved: true, reasons: [] })),
  };
  const publish = { publish: vi.fn<AutomationPublisher['publish']>(async body => {
    const existing = await tasks.getByKey(body.idempotencyKey); if (existing) return existing;
    const task: PublishTask = { id: randomUUID(), mode: 'live', idempotencyKey: body.idempotencyKey, requestHash: body.content, content: body.content, replyContent: null, status: 'published', publishedTweetId: 'post-' + randomUUID(), replyTweetId: null, estimatedCostMicros: 15000, errorMessage: null, createdAt: now().toISOString(), updatedAt: now().toISOString() };
    await tasks.create(task); return task;
  }) };
  const ensurePublisherReady = vi.fn(async () => {});
  const scheduledPosts = new Map<string, ScheduledPost>();
  const scheduler = {
    getByKey: vi.fn(async (key: string) => structuredClone(scheduledPosts.get(key) ?? null)),
    schedule: vi.fn(async (body: ScheduleInput) => {
      const existing = scheduledPosts.get(body.idempotencyKey);
      if (existing) {
        if (existing.content !== body.content || existing.scheduledAt !== body.scheduledAt) throw new DomainError('IDEMPOTENCY_CONFLICT', 409, '请求已变化');
        return { scheduled: structuredClone(existing), queued: existing.status === 'scheduled' };
      }
      const row: ScheduledPost = { ...body, id: randomUUID(), mode: 'live', mediaIds: [], mediaVersions: [], status: 'scheduled', requestHash: 'fixture', attempts: 0, nextAttemptAt: null, publishedTaskId: null, error: null, createdAt: now().toISOString(), updatedAt: now().toISOString() };
      scheduledPosts.set(body.idempotencyKey, structuredClone(row)); return { scheduled: row, queued: true };
    }),
  };
  const refreshConfiguration = vi.fn(async () => {});
  const service = new AutomationService({ store, cache, tasks, engine, publish, mode: 'live', now, ensurePublisherReady, scheduler, refreshConfiguration });
  return { service, store, cache, tasks, engine, publish, now, ensurePublisherReady, scheduler, scheduledPosts, refreshConfiguration, at: (value: string) => { date = new Date(value); } };
}

describe('automatic publication planning', () => {
  it('validates capacity, fixed slots, dates, timezone and locale without silently changing user constraints', () => {
    for (const change of [{ scheduleMode: 'random', dailyCount: 4, windowStart: '10:00', windowEnd: '14:00', minIntervalMinutes: 90 }, { fixedTimes: ['09:00', '09:00', '20:00'] }, { timezone: 'invalid/timezone' }, { endDate: '2026-12-06' }, { dailyCount: 0 }, { maxWeightedLength: 281 }]) {
      expect(() => validateAutoPlan(input(change as Partial<AutoPlanInput>))).toThrow(DomainError);
    }
    expect(validateAutoPlan(input()).enabled).toBe(false);
  });
  it('persists random slots across refresh, restart and a pause/resume with identical timing rules', async () => {
    const s = setup();
    const plan = await s.service.savePlan(input({ scheduleMode: 'random', fixedTimes: [], windowStart: '09:00', windowEnd: '22:00', minIntervalMinutes: 180 }));
    const first = await s.service.ensureDay(plan.id);
    expect(first).toHaveLength(3);
    expect((await s.service.ensureDay(plan.id)).map(row => row.id)).toEqual(first.map(row => row.id));
    const secondProcess = new AutomationService({ ...s, mode: 'live' });
    expect((await secondProcess.ensureDay(plan.id)).map(row => row.scheduledAt)).toEqual(first.map(row => row.scheduledAt));
    const updated = await s.service.savePlan({ ...plan, enabled: true }, plan.id);
    expect((await s.service.ensureDay(updated.id)).filter(row => row.planRevision === updated.revision).map(row => row.scheduledAt)).toEqual(first.map(row => row.scheduledAt));
    const moments = first.map(row => Date.parse(row.scheduledAt));
    expect(moments[1]! - moments[0]!).toBeGreaterThanOrEqual(180 * 60_000);
    expect(moments[2]! - moments[1]!).toBeGreaterThanOrEqual(180 * 60_000);
  });
  it('uses local calendar dates and rejects nonexistent DST wall times', () => {
    expect(automationDay(new Date('2026-12-06T17:00:00Z'), 'Asia/Shanghai')).toBe('2026-12-07');
    const plan = { ...input({ timezone: 'America/New_York', dailyCount: 1, fixedTimes: ['02:30'] }), id: randomUUID(), revision: 1, mode: 'live', archived: false, createdAt: '', updatedAt: '' } as AutoPlan;
    expect(() => automationTimes(plan, '2026-03-08')).toThrow('夏令时');
    plan.fixedTimes = ['01:30'];
    expect(automationTimes(plan, '2026-11-01')).toEqual(['2026-11-01T05:30:00.000Z']);
  });
  it('lets paused plans preview their day and adjust future slots without executing them', async () => {
    const s = setup(), plan = await s.service.savePlan(input());
    const runs = await s.service.ensureDay(plan.id);
    expect(runs.map(row => row.scheduledAt)).toEqual(['2026-12-07T01:00:00.000Z', '2026-12-07T06:00:00.000Z', '2026-12-07T12:00:00.000Z']);
    expect((await s.service.rescheduleRun(runs[0]!.id, '2026-12-07T02:00:00Z')).scheduledAt).toBe('2026-12-07T02:00:00.000Z');
    await expect(s.service.rescheduleRun(runs[0]!.id, '2026-12-07T05:30:00Z')).rejects.toThrow('最短间隔');
    await s.service.tick(); expect(s.engine.search).not.toHaveBeenCalled(); expect(s.publish.publish).not.toHaveBeenCalled();
    await s.service.archivePlan(plan.id); expect(await s.service.listPlans()).toEqual([]);
  });
  it('requires working content credentials before enabling a plan', async () => {
    const s = setup(); vi.mocked(s.engine.ensureReady).mockRejectedValue(new DomainError('AI_NOT_CONFIGURED', 503, '未配置'));
    await expect(s.service.savePlan(input({ enabled: true }))).rejects.toThrow('未配置');
    expect(await s.service.listPlans()).toEqual([]);
  });
  it('checks X credentials before enabling or preparing publication while keeping draft and trial independent', async () => {
    const s = setup(); s.ensurePublisherReady.mockRejectedValue(new DomainError('CREDENTIALS_UNAVAILABLE', 503, 'X 未配置'));
    await expect(s.service.savePlan(input({ enabled: true }))).rejects.toThrow('X 未配置');
    const draft = await s.service.savePlan(input({ enabled: true, runMode: 'draft' }));
    expect((await s.service.trial(draft.id)).status).toBe('draft');
    s.ensurePublisherReady.mockResolvedValue(undefined);
    const plan = await s.service.savePlan(input({ enabled: true }));
    s.ensurePublisherReady.mockRejectedValue(new DomainError('CREDENTIALS_UNAVAILABLE', 503, 'X 未配置'));
    vi.mocked(s.engine.search).mockClear(); s.at('2026-12-07T00:50:00Z'); await s.service.tick();
    expect(s.engine.search).toHaveBeenCalledTimes(1); // Only the enabled draft plan searches.
    expect((await s.service.listRuns({ planId: plan.id, day: '2026-12-07' })).find(row => row.slot === 0)?.status).toBe('failed');
    expect(s.publish.publish).not.toHaveBeenCalled();
  });
  it('counts consumed revisions even when over a thousand newer skipped records share the day', async () => {
    const s = setup(), plan = await s.service.savePlan(input({ dailyCount: 1, fixedTimes: ['14:00'] }));
    const first = (await s.service.ensureDay(plan.id))[0]!;
    await s.store.updateRun({ ...first, status: 'published', scheduledAt: '2026-12-07T01:00:00Z' });
    for (let i = 1; i <= 1001; i++) await s.store.createRun({ ...first, id: randomUUID(), planRevision: i + 1, status: 'skipped' });
    const next = { ...plan, revision: 1003 }; await s.store.savePlan(next, plan.revision);
    expect((await s.service.ensureDay(plan.id)).filter(row => row.planRevision === next.revision && row.status === 'pending')).toEqual([]);
  });
});

describe('automatic content generation and publication', () => {
  it('persists actionable trial guidance for truncated output without exposing the upstream error', async () => {
    const s = setup(), plan = await s.service.savePlan(input());
    vi.mocked(s.engine.generate).mockRejectedValue(new DomainError('AI_OUTPUT_TRUNCATED', 502, 'private upstream response: test-secret-value'));
    const trial = await s.service.trial(plan.id);
    expect(trial).toMatchObject({ status: 'failed', attempts: 0, reason: '模型输出达到长度上限，请在系统设置增加输出上限或缩短要求。', publishedTaskId: null, publishedTweetId: null });
    expect((await s.store.getRun(trial.id, 'live'))?.reason).toBe(trial.reason);
    expect(JSON.stringify(trial)).not.toContain('test-secret-value');
    expect(s.engine.review).not.toHaveBeenCalled(); expect(s.publish.publish).not.toHaveBeenCalled();
  });
  it('explains an unavailable content service and leaves the scheduled failure terminal without retrying', async () => {
    const s = setup(), plan = await s.service.savePlan(input({ enabled: true }));
    vi.mocked(s.engine.search).mockRejectedValue(new DomainError('CONTENT_SERVICE_UNAVAILABLE', 502, 'private upstream response: test-secret-value'));
    s.at('2026-12-07T00:50:00Z'); await s.service.tick();
    const run = (await s.service.listRuns({ planId: plan.id, day: '2026-12-07' })).find(row => row.slot === 0)!;
    expect(run).toMatchObject({ status: 'failed', reason: '内容服务未按时完成或暂不可用，本次未发布，请检查服务状态。', publishedTaskId: null, publishedTweetId: null });
    expect(JSON.stringify(run)).not.toContain('test-secret-value');
    s.at('2026-12-07T01:00:00Z'); await s.service.tick();
    expect(s.engine.search).toHaveBeenCalledTimes(1); expect(s.engine.generate).not.toHaveBeenCalled(); expect(s.publish.publish).not.toHaveBeenCalled();
  });
  it('keeps trials separate from daily quota and never publishes, even for an enabled publish plan', async () => {
    const s = setup(), plan = await s.service.savePlan(input({ enabled: true }));
    const trial = await s.service.trial(plan.id);
    expect(trial).toMatchObject({ status: 'draft', planId: plan.id, sourceIds: ['source-1'] });
    expect(trial.day).toMatch(/^trial:/);
    expect(s.publish.publish).not.toHaveBeenCalled();
    expect(await s.service.ensureDay(plan.id)).toHaveLength(3);
  });
  it('generates shortly before a slot, records checks and publishes once across parallel workers', async () => {
    const s = setup(), plan = await s.service.savePlan(input({ enabled: true }));
    await s.service.tick(); expect(s.engine.search).not.toHaveBeenCalled();
    s.at('2026-12-07T00:50:00Z'); await s.service.tick();
    const ready = (await s.service.listRuns({ planId: plan.id, day: '2026-12-07' })).find(row => row.slot === 0)!;
    expect(ready.status).toBe('ready'); expect(ready.checks).toContain('AI 内容复核通过'); expect(s.publish.publish).not.toHaveBeenCalled();
    s.at('2026-12-07T01:00:00Z');
    const worker = new AutomationService({ ...s, mode: 'live' });
    await Promise.all([s.service.tick(), worker.tick()]);
    expect(s.publish.publish).toHaveBeenCalledTimes(1);
    expect(s.publish.publish.mock.calls[0]![0].idempotencyKey).toBe('auto-run-' + ready.id);
    expect((await s.service.listRuns({ planId: plan.id, day: ready.day })).find(row => row.id === ready.id)?.status).toBe('published');
  });
  it('finds due work and recovers interrupted publication beneath more than a thousand future records', async () => {
    const s = setup(), plan = await s.service.savePlan(input({ enabled: true })), first = (await s.service.ensureDay(plan.id))[0]!;
    const interrupted = await s.store.createRun({ ...first, id: randomUUID(), slot: 99, planRevision: 0, status: 'publishing' });
    for (let i = 0; i < 1001; i++) {
      const date = new Date(Date.parse('2030-01-01T01:00:00Z') + i * 86400_000).toISOString();
      await s.store.createRun({ ...first, id: randomUUID(), day: date.slice(0, 10), scheduledAt: date });
    }
    s.at('2026-12-07T00:50:00Z'); await s.service.tick();
    expect((await s.store.getRun(interrupted.id, 'live'))?.status).toBe('uncertain');
    expect((await s.store.getRun(first.id, 'live'))?.status).toBe('ready');
    s.at('2026-12-07T01:00:00Z'); await s.service.tick(); expect(s.publish.publish).toHaveBeenCalledTimes(1);
  });
  it('restarts research at the new preparation time when a ready run is rescheduled', async () => {
    const s = setup(), plan = await s.service.savePlan(input({ enabled: true }));
    s.at('2026-12-07T00:50:00Z'); await s.service.tick();
    const row = (await s.service.listRuns({ planId: plan.id, day: '2026-12-07' })).find(run => run.slot === 0)!;
    expect(row.status).toBe('ready');
    const moved = await s.service.rescheduleRun(row.id, '2026-12-07T02:00:00Z');
    expect(moved).toMatchObject({ status: 'pending', content: '', topic: '', sources: [], sourceIds: [], checks: [], attempts: 0 });
    s.at('2026-12-07T01:00:00Z'); await s.service.tick(); expect(s.publish.publish).not.toHaveBeenCalled();
    expect(s.engine.search).toHaveBeenCalledTimes(1);
    s.at('2026-12-07T01:50:00Z'); await s.service.tick(); expect(s.engine.search).toHaveBeenCalledTimes(2);
    expect((await s.store.getRun(row.id, 'live'))?.status).toBe('ready');
  });
  it('does not catch up missed publications or regenerate elapsed slots after an edit', async () => {
    const s = setup(), plan = await s.service.savePlan(input({ enabled: true }));
    await s.service.ensureDay(plan.id);
    s.at('2026-12-07T02:00:00Z'); await s.service.tick();
    expect(s.publish.publish).not.toHaveBeenCalled();
    expect((await s.service.listRuns({ planId: plan.id, day: '2026-12-07' })).find(row => row.slot === 0)?.status).toBe('skipped');
    const updated = await s.service.savePlan({ ...plan, prompt: '换一个新的观察角度' }, plan.id);
    const rows = (await s.service.ensureDay(plan.id)).filter(row => row.planRevision === updated.revision);
    expect(rows.filter(row => row.status === 'pending')).toHaveLength(2);
  });
  it('rechecks a pause after an in-flight generation and cancels ready tasks after edits', async () => {
    const s = setup(), plan = await s.service.savePlan(input({ enabled: true }));
    let release!: () => void;
    vi.mocked(s.engine.generate).mockImplementation(async ({ sources }) => {
      await new Promise<void>(resolve => { release = resolve; });
      return { text: '这个项目提供了可复核的结果，可以继续观察它在实际使用中的表现。', topic: '研究结果', sourceIds: sources.map(row => row.id), skipReason: null };
    });
    s.at('2026-12-07T00:50:00Z'); const pending = s.service.tick();
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    await s.service.savePlan({ ...plan, enabled: false }, plan.id); release(); await pending;
    expect((await s.service.listRuns({ planId: plan.id })).every(row => row.status === 'skipped')).toBe(true);
    s.at('2026-12-07T01:00:00Z'); await s.service.tick(); expect(s.publish.publish).not.toHaveBeenCalled();
  });
  it('rewrites forbidden or defensive text at most twice then skips without sending', async () => {
    const s = setup(), plan = await s.service.savePlan(input({ forbiddenWords: ['绝对赚钱'] }));
    vi.mocked(s.engine.generate).mockResolvedValue({ text: '这不是建议，而是观察。绝 对 赚 钱，仅供参考。', topic: '话题', sourceIds: ['source-1'], skipReason: null });
    const result = await s.service.trial(plan.id);
    expect(result.status).toBe('skipped'); expect(result.attempts).toBe(3);
    expect(s.engine.generate).toHaveBeenCalledTimes(3); expect(s.publish.publish).not.toHaveBeenCalled();
    expect(result.reason).toContain('重写后');
  });
  it('requires actual source identifiers, allows facts to be rejected by the independent review, and handles budget failures', async () => {
    const s = setup(), plan = await s.service.savePlan(input());
    vi.mocked(s.engine.generate).mockResolvedValue({ text: '提供了具体的方法和结果，可以据此继续观察后续进展。', topic: '新事件', sourceIds: ['invented-source'], skipReason: null });
    expect((await s.service.trial(plan.id)).reason).toContain('来源');
    vi.mocked(s.engine.generate).mockImplementation(async ({ sources }) => ({ text: '提供了具体的方法和结果，可以据此继续观察后续进展。', topic: '新事件', sourceIds: sources.map(row => row.id), skipReason: null }));
    vi.mocked(s.engine.review).mockResolvedValue({ approved: false, reasons: ['正文与提供的资料不一致。'] });
    expect((await s.service.trial(plan.id)).reason).toContain('资料不一致');
    vi.mocked(s.engine.search).mockRejectedValue(new DomainError('BUDGET_EXCEEDED', 503, 'budget exhausted'));
    expect(await s.service.trial(plan.id)).toMatchObject({ status: 'failed', reason: '现有总预算不足，本次未继续执行。' });
  });
  it('preserves a fully occupied 280-character post when its requested hashtag already exists', async () => {
    const s = setup(), plan = await s.service.savePlan(input({ hashtags: ['ok'] }));
    const content = 'a'.repeat(276) + ' #ok'; expect(content).toHaveLength(280);
    vi.mocked(s.engine.generate).mockResolvedValue({ text: content, topic: '边界测试', sourceIds: ['source-1'], skipReason: null });
    expect(await s.service.trial(plan.id)).toMatchObject({ status: 'draft', content });
  });
  it('prevents a recent unknown publication from being followed by another automatic post', async () => {
    const s = setup(), plan = await s.service.savePlan(input({ enabled: true }));
    s.at('2026-12-07T00:50:00Z'); await s.service.tick();
    const query = vi.spyOn(s.tasks, 'list');
    await s.tasks.create({ id: randomUUID(), mode: 'live', idempotencyKey: 'unknown-previous-publication', requestHash: 'unknown', content: 'An earlier request.', replyContent: null, status: 'uncertain', publishedTweetId: null, replyTweetId: null, estimatedCostMicros: 15000, errorMessage: 'PUBLISH_OUTCOME_UNKNOWN', createdAt: '2026-12-07T00:55:00Z', updatedAt: '2026-12-07T00:55:00Z' });
    s.at('2026-12-07T01:00:00Z'); await s.service.tick();
    expect(s.publish.publish).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith('live', { statuses: ['published', 'partial', 'publishing', 'uncertain'], updatedSince: '2026-12-07T00:00:00.000Z', limit: 10000 });
    expect((await s.service.listRuns({ planId: plan.id, day: '2026-12-07' })).find(row => row.slot === 0)?.reason).toContain('最短间隔');
  });
  it('recovers a committed publish task and leaves an unknown interrupted send for manual review without retrying', async () => {
    const s = setup(), plan = await s.service.savePlan(input());
    const rows = await s.service.ensureDay(plan.id);
    for (const row of rows.slice(0, 2)) { row.status = 'publishing'; await s.store.updateRun(row, 'pending'); }
    const task = await s.publish.publish({ content: '已经成功提交的内容。', idempotencyKey: 'auto-run-' + rows[0]!.id, allowUrl: false, splitUrlToReply: false });
    s.publish.publish.mockClear();
    await s.service.tick();
    expect(await s.store.getRun(rows[0]!.id, 'live')).toMatchObject({ status: 'published', publishedTweetId: task.publishedTweetId });
    expect(await s.store.getRun(rows[1]!.id, 'live')).toMatchObject({ status: 'uncertain', publishedTweetId: null });
    expect(s.publish.publish).not.toHaveBeenCalled();
  });
  it('uses generated queries from the full prompt, rotates keyword priority, and merges sources with unique identifiers', async () => {
    const s = setup(), plan = await s.service.savePlan(input());
    s.engine.queries = vi.fn(async () => ['开源 研究进展', 'AI 发布结果']);
    const result = await s.service.trial(plan.id);
    expect(s.engine.queries).toHaveBeenCalledWith(expect.objectContaining({ plan: expect.objectContaining({ prompt: plan.prompt }) }));
    expect(s.engine.search).toHaveBeenCalledTimes(2);
    expect(result.sources).toHaveLength(1); expect(result.sources[0]!.id).toBe('source-1');
  });
  it('keeps successful publications inside the daily count after changing the plan revision', async () => {
    const s = setup(), plan = await s.service.savePlan(input({ enabled: true, dailyCount: 1, fixedTimes: ['09:00'] }));
    s.at('2026-12-07T00:50:00Z'); await s.service.tick(); s.at('2026-12-07T01:00:00Z'); await s.service.tick();
    expect(s.publish.publish).toHaveBeenCalledTimes(1);
    await s.service.savePlan({ ...plan, fixedTimes: ['14:00'] }, plan.id);
    expect((await s.service.ensureDay(plan.id)).filter(row => row.status === 'pending')).toHaveLength(0);
    s.at('2026-12-07T06:00:00Z'); await s.service.tick(); expect(s.publish.publish).toHaveBeenCalledTimes(1);
  });
  it('rechecks duplicates immediately before sending even when another post appeared after preparation', async () => {
    const s = setup(), plan = await s.service.savePlan(input({ enabled: true }));
    s.at('2026-12-07T00:50:00Z'); await s.service.tick();
    const ready = (await s.service.listRuns({ planId: plan.id, day: '2026-12-07' })).find(row => row.status === 'ready')!;
    await s.publish.publish({ content: ready.content, allowUrl: false, splitUrlToReply: false, idempotencyKey: 'manually-published-same-content' });
    s.publish.publish.mockClear(); s.at('2026-12-07T01:00:00Z'); await s.service.tick();
    expect(s.publish.publish).not.toHaveBeenCalled();
    expect((await s.store.getRun(ready.id, 'live'))?.reason).toContain('近期已发布内容');
  });
});

describe('human approval before scheduling', () => {
  const one = () => input({ dailyCount: 1, fixedTimes: ['14:00'], runMode: 'review' });
  it('validates review and hot-post settings without accepting malformed limits', () => {
    expect(validateAutoPlan(one())).toMatchObject({ runMode: 'review', useXHotPosts: false, hotPostWindowHours: 24 });
    for (const change of [{ useXHotPosts: 'true' }, { hotPostWindowHours: 48 }, { hotPostMinLikes: -1 }, { hotPostMinViews: 1.5 }]) expect(() => validateAutoPlan({ ...one(), ...change })).toThrow(DomainError);
  });
  it('generates a paused plan early, refreshes configuration per candidate and never publishes a legacy publish plan', async () => {
    const s = setup(), plan = await s.service.savePlan(input());
    const content = ['代充便宜的部分往往藏在账号控制权里，购买之前先问清楚服务由谁登录。', '开源模型的体验差异，实际常常来自上下文处理和工具调用的稳定程度。', '写作工具每天增加新功能，能否减少修改次数，比参数列表长短更有参考价值。'];
    let index = 0;
    vi.mocked(s.engine.generate).mockImplementation(async ({ sources }) => ({ text: content[index++]!, topic: `观察${index}`, sourceIds: sources.map(row => row.id), skipReason: null }));
    const [runs] = await Promise.all([s.service.generateDay(plan.id), s.service.generateDay(plan.id)]);
    expect(runs.map(row => row.status)).toEqual(['draft', 'draft', 'draft']);
    expect(s.engine.generate).toHaveBeenCalledTimes(3);
    expect(s.refreshConfiguration).toHaveBeenCalledTimes(3);
    expect(s.engine.ensureReady).toHaveBeenCalledWith(expect.objectContaining({ id: plan.id }));
    expect(s.publish.publish).not.toHaveBeenCalled(); expect(s.scheduler.schedule).not.toHaveBeenCalled();
  });
  it('keeps enabled review mode waiting for confirmation after its scheduled time', async () => {
    const s = setup(), plan = await s.service.savePlan({ ...one(), enabled: true });
    s.at('2026-12-07T05:50:00Z'); await s.service.tick();
    s.at('2026-12-07T06:01:00Z'); await s.service.tick();
    expect((await s.service.listRuns({ planId: plan.id, day: '2026-12-07' }))[0]?.status).toBe('draft');
    expect(s.publish.publish).not.toHaveBeenCalled(); expect(s.scheduler.schedule).not.toHaveBeenCalled();
  });
  it('lets a manual retry recover an interrupted paused preparation without an automatic paid retry', async () => {
    const s = setup(), plan = await s.service.savePlan(one()), [run] = await s.service.ensureDay(plan.id);
    await s.store.updateRun({ ...run!, status: 'researching', updatedAt: '2026-12-06T23:00:00Z' }, 'pending');
    await s.service.tick();
    expect(s.engine.generate).not.toHaveBeenCalled();
    expect((await s.store.getRun(run!.id, 'live'))?.status).toBe('researching');
    const [recovered] = await s.service.generateDay(plan.id);
    expect(recovered).toMatchObject({ id: run!.id, status: 'draft', attempts: 1 });
    await s.service.generateDay(plan.id);
    expect(s.engine.generate).toHaveBeenCalledTimes(1);
    expect(s.scheduler.schedule).not.toHaveBeenCalled(); expect(s.publish.publish).not.toHaveBeenCalled();
  });
  it('never automatically restarts an interrupted preparation for an enabled plan', async () => {
    const s = setup(), plan = await s.service.savePlan({ ...one(), enabled: true }), [run] = await s.service.ensureDay(plan.id);
    await s.store.updateRun({ ...run!, status: 'researching' }, 'pending');
    s.at('2026-12-07T05:50:00Z'); await s.service.tick();
    expect((await s.store.getRun(run!.id, 'live'))?.status).toBe('skipped');
    expect(s.engine.search).not.toHaveBeenCalled(); expect(s.engine.generate).not.toHaveBeenCalled();
    expect(s.scheduler.schedule).not.toHaveBeenCalled(); expect(s.publish.publish).not.toHaveBeenCalled();
  });
  it('lets an explicit retry recover a failed candidate after the content service is fixed', async () => {
    const s = setup(), plan = await s.service.savePlan(one());
    vi.mocked(s.engine.generate).mockRejectedValueOnce(new DomainError('CONTENT_SERVICE_UNAVAILABLE', 503, 'temporary outage'));
    const [failed] = await s.service.generateDay(plan.id);
    expect(failed?.status).toBe('failed');
    await s.store.updateRun({ ...failed!, checks: ['旧错误检查结果'], attempts: 7 }, 'failed');
    await s.service.tick(); expect(s.engine.generate).toHaveBeenCalledTimes(1);
    const [retried] = await s.service.generateDay(plan.id);
    expect(retried).toMatchObject({ id: failed!.id, status: 'draft', attempts: 1 });
    expect(retried?.checks).not.toContain('旧错误检查结果');
    expect(s.engine.generate).toHaveBeenCalledTimes(2);
    expect(s.scheduler.schedule).not.toHaveBeenCalled(); expect(s.publish.publish).not.toHaveBeenCalled();
  });
  it('uses X sources, retains photos and videos for preview, and queues only after explicit approval', async () => {
    const s = setup(), plan = await s.service.savePlan({ ...one(), useXHotPosts: true, hotPostWindowHours: 168, hotPostMinLikes: 100, hotPostMinViews: 1000 });
    const post: Post = { id: '123456', text: '一个短热帖', authorHandle: 'author', authorName: 'Author', lang: 'zh', likes: 120, retweets: 12, replies: 5, views: 3000, createdAt: '2026-12-05T00:00:00Z', url: 'https://x.com/author/status/123456', mediaUrls: ['https://pbs.twimg.com/media/image.jpg'], media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/image.jpg' }, { type: 'video', url: 'https://video.twimg.com/video.mp4', previewUrl: 'https://pbs.twimg.com/video.jpg' }], isReply: false, isRetweet: false };
    s.engine.hotPosts = vi.fn(async () => [{ id: 'hot-1', title: '热门讨论', url: post.url, content: post.text, publishedAt: post.createdAt, xPost: post }]);
    const [run] = await s.service.generateDay(plan.id);
    expect(run?.status).toBe('draft'); expect(s.engine.search).not.toHaveBeenCalled(); expect(s.engine.hotPosts).toHaveBeenCalled();
    const approved = await s.service.approveRun(run!.id);
    expect(approved.run).toMatchObject({ status: 'queued', queuedScheduleId: approved.scheduled.id, confirmedAt: s.now().toISOString() });
    expect(approved.scheduled.sourcePosts?.[0]?.media).toEqual(post.media);
    expect(approved.scheduled.mediaIds).toEqual([]); expect(s.publish.publish).not.toHaveBeenCalled();
  });
  it('prevents concurrent or repeated confirmations from creating multiple queued posts', async () => {
    const s = setup(), plan = await s.service.savePlan(one()), [run] = await s.service.generateDay(plan.id);
    const results = await Promise.all([s.service.approveRun(run!.id), s.service.approveRun(run!.id), s.service.approveRun(run!.id)]);
    expect(new Set(results.map(row => row.scheduled.id)).size).toBe(1);
    expect(s.scheduledPosts.size).toBe(1);
    expect(results[0]?.scheduled.idempotencyKey).toBe(`auto-approved-${run!.id}`);
    await expect(s.service.approveRun(run!.id, { content: '确认后另一个正文' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect(s.scheduledPosts.size).toBe(1);
  });
  it('rechecks edited text and does not carry an old AI verdict into the edited post', async () => {
    const s = setup(), plan = await s.service.savePlan({ ...one(), forbiddenWords: ['泄密'] }), [run] = await s.service.generateDay(plan.id);
    for (const content of ['泄密内容', '访问 https://example.com', '先声明，这个工具挺方便', '太'.repeat(141), '']) await expect(s.service.approveRun(run!.id, { content })).rejects.toMatchObject({ code: 'AUTOMATION_CONTENT_INVALID' });
    expect(s.scheduledPosts.size).toBe(0);
    const edited = '代充便宜之前，先看账号控制权交给谁，能不能自己修改密码。';
    const result = await s.service.approveRun(run!.id, { content: edited });
    expect(result.scheduled.content).toBe(edited);
    expect(result.run.checks).toContain('人工编辑并确认');
    expect(result.run.checks).not.toContain('AI 内容复核通过');
    expect(s.engine.review).toHaveBeenCalledTimes(1);
  });
  it('requires expired previews to move to a future time on the original date', async () => {
    const s = setup(), plan = await s.service.savePlan(one()), [run] = await s.service.generateDay(plan.id);
    s.at('2026-12-07T06:01:00Z');
    await expect(s.service.approveRun(run!.id)).rejects.toThrow('原计划日期');
    await expect(s.service.approveRun(run!.id, { scheduledAt: '2026-12-08T06:00:00Z' })).rejects.toThrow('原计划日期');
    const result = await s.service.approveRun(run!.id, { scheduledAt: '2026-12-07T07:00:00Z' });
    expect(result.scheduled.scheduledAt).toBe('2026-12-07T07:00:00.000Z');
  });
  it('recovers a durable schedule after the automation save was interrupted, even after archiving', async () => {
    const s = setup(), plan = await s.service.savePlan(one()), [run] = await s.service.generateDay(plan.id);
    const update = s.store.updateRun.bind(s.store);
    const interrupted = vi.spyOn(s.store, 'updateRun').mockImplementation(async (row, expected) => { if (row.status === 'queued') throw new Error('write interrupted'); return update(row, expected); });
    await expect(s.service.approveRun(run!.id)).rejects.toThrow('write interrupted');
    interrupted.mockRestore(); expect(s.scheduledPosts.size).toBe(1);
    await s.service.archivePlan(plan.id); s.at('2026-12-07T08:00:00Z'); await s.service.tick();
    const recovered = await s.store.getRun(run!.id, 'live');
    expect(recovered?.status).toBe('queued');
    const retry = await s.service.approveRun(run!.id);
    expect(retry.scheduled.id).toBe(recovered?.queuedScheduleId); expect(s.scheduledPosts.size).toBe(1);
    expect(s.publish.publish).not.toHaveBeenCalled();
  });
  it('leaves confirmed queues in the workbench when plans are paused or archived, and does not revive cancellations', async () => {
    const s = setup(), plan = await s.service.savePlan(one()), [run] = await s.service.generateDay(plan.id);
    const result = await s.service.approveRun(run!.id);
    await s.service.savePlan({ ...plan, enabled: false }, plan.id); await s.service.archivePlan(plan.id);
    expect((await s.store.getRun(run!.id, 'live'))?.status).toBe('queued');
    s.scheduledPosts.set(result.scheduled.idempotencyKey, { ...result.scheduled, status: 'cancelled' });
    expect(await s.service.approveRun(run!.id)).toMatchObject({ queued: false, scheduled: { id: result.scheduled.id, status: 'cancelled' } });
    expect(s.scheduledPosts.size).toBe(1);
  });
  it('keeps trial runs read-only and rejects confirmation for invalidated plan revisions', async () => {
    const s = setup(), plan = await s.service.savePlan(one()), trial = await s.service.trial(plan.id);
    await expect(s.service.approveRun(trial.id)).rejects.toMatchObject({ code: 'AUTOMATION_RUN_LOCKED' });
    const [run] = await s.service.generateDay(plan.id);
    await s.service.savePlan({ ...plan, prompt: '调整了内容要求' }, plan.id);
    await expect(s.service.approveRun(run!.id)).rejects.toMatchObject({ code: 'AUTOMATION_RUN_LOCKED' });
    expect(s.scheduledPosts.size).toBe(0);
  });
});
