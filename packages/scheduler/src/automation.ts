import { createHash, randomUUID } from 'node:crypto';
import {
  analyzePostText, DomainError, type AutoPlan, type AutoPlanInput, type AutoRun, type AutoRunQuery, type AutoRunStatus,
  type AutomationContentEngine, type AutomationPublisher, type AutomationStore,
  type CacheStore, type GeneratedPost, type Mode, type ResearchSource, type ScheduledPost, type TaskStore,
} from '@x-pulse/core';
import type { SchedulerService } from './service.js';

const minute = 60_000;
const generationLead = 10 * minute;
const lateTolerance = 2 * minute;
const pendingStatuses: AutoRunStatus[] = ['pending', 'researching', 'ready'];
const consumedStatuses: AutoRunStatus[] = ['published', 'publishing', 'uncertain', 'draft', 'queued'];
const clockPattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const defensive = /这(?:并)?不是.{0,30}而是|我(?:并)?不是.{0,30}(?:只是|而是)|不要误会|不构成.{0,16}建议|仅供参考|先声明|声明一下|并不是说|并不意味着|并非.{0,30}而是|不是为了.{0,30}而是/i;

function invalid(message: string): never { throw new DomainError('INVALID_AUTOMATION_PLAN', 422, message); }
function normalized(value: string): string { return value.normalize('NFKC').toLocaleLowerCase().replace(/[\s\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, ''); }
function compact(value: string): string { return normalized(value).replace(/[^\p{L}\p{N}]/gu, ''); }
function text(value: unknown, label: string, max: number, fallback = ''): string {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || value.length > max) invalid(`${label}格式不正确或过长。`);
  return value.trim();
}
function integer(value: unknown, fallback: number, min: number, max: number, label: string): number {
  const number = value === undefined ? fallback : value;
  if (typeof number !== 'number' || !Number.isInteger(number) || number < min || number > max) invalid(`${label}需要为 ${min}–${max} 之间的整数。`);
  return number;
}
function list(value: unknown, label: string, maxCount: number, maxLength: number): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxCount || value.some(item => typeof item !== 'string' || item.length > maxLength)) invalid(`${label}格式不正确或数量过多。`);
  const unique = new Map<string, string>();
  for (const item of value as string[]) if (item.trim()) unique.set(normalized(item.trim()), item.trim());
  return [...unique.values()];
}
function isDay(value: string): boolean { return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value; }
function parts(date: Date, timezone: string): Record<string, string> {
  return Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(item => [item.type, item.value]));
}
export function automationDay(date: Date, timezone: string): string { const p = parts(date, timezone); return `${p.year}-${p.month}-${p.day}`; }
function shiftDay(day: string, amount: number): string { return new Date(Date.parse(day + 'T12:00:00Z') + amount * 86400_000).toISOString().slice(0, 10); }
function clockMinutes(clock: string): number { return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)); }
function localMinute(day: string, minutes: number, timezone: string): number {
  const [year, month, date] = day.split('-').map(Number);
  const hour = Math.floor(minutes / 60), minuteOfHour = minutes % 60;
  const target = Date.UTC(year!, month! - 1, date!, hour, minuteOfHour);
  let guess = target;
  for (let i = 0; i < 5; i++) {
    const p = parts(new Date(guess), timezone);
    const projected = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
    if (projected === target) break;
    guess += target - projected;
  }
  const matches = (instant: number) => {
    const p = parts(new Date(instant), timezone);
    return `${p.year}-${p.month}-${p.day}` === day && Number(p.hour) === hour && Number(p.minute) === minuteOfHour;
  };
  // Ambiguous autumn wall times map to one, stable (earlier) occurrence.
  const candidates = [guess - 7200_000, guess - 3600_000, guess - 1800_000, guess, guess + 1800_000, guess + 3600_000, guess + 7200_000].filter(matches);
  if (!candidates.length) invalid('该日期的发布时间因夏令时调整而不存在，请更换时间。');
  return Math.min(...candidates);
}

export function validateAutoPlan(input: unknown, now = new Date()): AutoPlanInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('请填写完整的自动发帖计划。');
  const value = input as Record<string, unknown>;
  const timezone = text(value.timezone, '时区', 80, 'Asia/Shanghai');
  try { parts(now, timezone); } catch { invalid('请选择有效的 IANA 时区。'); }
  const name = text(value.name, '计划名称', 80);
  if (!name) invalid('请填写计划名称。');
  const keywords = list(value.keywords, '关键词', 30, 120);
  const prompt = text(value.prompt, '提示词', 6000);
  if (!keywords.length && !prompt) invalid('关键词和提示词至少填写一项。');
  const dailyCount = integer(value.dailyCount, 3, 1, 20, '每日篇数');
  const minIntervalMinutes = integer(value.minIntervalMinutes, 180, 1, 1440, '最短间隔');
  const intervalMinutes = integer(value.intervalMinutes, 180, 1, 1440, '固定间隔');
  const scheduleMode = value.scheduleMode ?? 'random';
  if (!['fixed', 'interval', 'random'].includes(String(scheduleMode))) invalid('发布时间模式无效。');
  const fixedTimes = list(value.fixedTimes, '固定时刻', 20, 5).sort();
  if (fixedTimes.some(item => !clockPattern.test(item))) invalid('固定时刻请使用 HH:mm 格式。');
  const windowStart = text(value.windowStart, '开始时间', 5, '10:00');
  const windowEnd = text(value.windowEnd, '结束时间', 5, '22:00');
  if (!clockPattern.test(windowStart) || !clockPattern.test(windowEnd) || windowStart > windowEnd) invalid('时间窗口必须在同一天内，结束时间不能早于开始时间。');
  if (scheduleMode === 'fixed') {
    if (fixedTimes.length !== dailyCount) invalid('固定时刻数量需要与每日篇数一致，且不能重复。');
    if (fixedTimes.some((item, index) => index > 0 && clockMinutes(item) - clockMinutes(fixedTimes[index - 1]!) < minIntervalMinutes)) invalid('固定时刻之间小于设定的最短间隔。');
  } else {
    const gap = scheduleMode === 'interval' ? intervalMinutes : minIntervalMinutes;
    if (gap < minIntervalMinutes || (dailyCount - 1) * gap > clockMinutes(windowEnd) - clockMinutes(windowStart)) invalid('每日篇数与时间窗口、间隔冲突，请减少篇数或扩大时间窗口。');
  }
  const startDate = text(value.startDate, '开始日期', 10, automationDay(now, timezone));
  const endDate = value.endDate === null || value.endDate === '' || value.endDate === undefined ? null : text(value.endDate, '结束日期', 10);
  if (!isDay(startDate) || (endDate && (!isDay(endDate) || endDate < startDate))) invalid('生效日期无效，结束日期不能早于开始日期。');
  const language = text(value.language, '语言', 32, 'zh-CN');
  if (!/^[A-Za-z][A-Za-z0-9-]{1,31}$/.test(language)) invalid('语言请使用 zh-CN、en 等语言代码。');
  const hashtags = list(value.hashtags, '标签', 5, 41).map(tag => tag.replace(/^#/, ''));
  if (hashtags.some(tag => !/^[\p{L}\p{N}_]{1,40}$/u.test(tag))) invalid('标签仅支持文字、数字和下划线。');
  const runMode = value.runMode ?? 'draft', recency = value.recency ?? 'day';
  if (!['publish', 'draft', 'review'].includes(String(runMode)) || !['day', 'week', 'month', 'any'].includes(String(recency))) invalid('执行方式或检索时间范围无效。');
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') invalid('启停状态无效。');
  if (value.allowLinks !== undefined && typeof value.allowLinks !== 'boolean') invalid('链接设置无效。');
  if (value.useXHotPosts !== undefined && typeof value.useXHotPosts !== 'boolean') invalid('X 热帖筛选设置无效。');
  const hotPostWindowHours = value.hotPostWindowHours ?? 24;
  if (hotPostWindowHours !== 24 && hotPostWindowHours !== 168) invalid('X 热帖时间范围无效。');
  return { name, keywords, prompt, enabled: value.enabled === true, dailyCount, timezone, startDate, endDate, scheduleMode: scheduleMode as AutoPlanInput['scheduleMode'], fixedTimes, windowStart, windowEnd, intervalMinutes, minIntervalMinutes, language, maxWeightedLength: integer(value.maxWeightedLength, 280, 40, 280, '发布长度'), allowLinks: value.allowLinks === true, hashtags, forbiddenWords: list(value.forbiddenWords, '禁词', 200, 100), excludedKeywords: list(value.excludedKeywords, '排除关键词', 100, 120), forbiddenTopics: list(value.forbiddenTopics, '禁止话题', 50, 200), runMode: runMode as AutoPlanInput['runMode'], recency: recency as AutoPlanInput['recency'], useXHotPosts: value.useXHotPosts === true, hotPostWindowHours, hotPostMinLikes: integer(value.hotPostMinLikes, 0, 0, 1_000_000_000, '热帖最低点赞'), hotPostMinViews: integer(value.hotPostMinViews, 0, 0, 1_000_000_000, '热帖最低浏览') };
}

export function automationTimes(plan: AutoPlan, day: string): string[] {
  if (!isDay(day)) invalid('排期日期需要使用 YYYY-MM-DD 格式。');
  let values: number[];
  if (plan.scheduleMode === 'fixed') values = plan.fixedTimes.map(clockMinutes);
  else if (plan.scheduleMode === 'interval') values = Array.from({ length: plan.dailyCount }, (_, i) => clockMinutes(plan.windowStart) + i * plan.intervalMinutes);
  else {
    const start = clockMinutes(plan.windowStart), spare = clockMinutes(plan.windowEnd) - start - (plan.dailyCount - 1) * plan.minIntervalMinutes;
    const jitter = Array.from({ length: plan.dailyCount }, (_, i) => createHash('sha256').update(`${plan.id}:${day}:${i}`).digest().readUInt32BE(0) % (spare + 1)).sort((a, b) => a - b);
    values = jitter.map((value, i) => start + i * plan.minIntervalMinutes + value);
  }
  const times = values.map(value => localMinute(day, value, plan.timezone)).sort((a, b) => a - b);
  if (times.some((value, i) => i > 0 && value - times[i - 1]! < plan.minIntervalMinutes * minute)) invalid('该日期的实际时间间隔受夏令时影响，请调整时刻。');
  return times.map(value => new Date(value).toISOString());
}
function similar(a: string, b: string): boolean {
  const left = compact(a), right = compact(b);
  if (!left || !right) return false;
  if (left === right) return true;
  if (Math.min(left.length, right.length) < 24) return false;
  const grams = (value: string) => new Set(Array.from({ length: value.length - 1 }, (_, i) => value.slice(i, i + 2)));
  const x = grams(left), y = grams(right);
  let shared = 0; for (const gram of x) if (y.has(gram)) shared++;
  return 2 * shared / (x.size + y.size) >= .88;
}
function reasonFor(error: unknown): string {
  if (error instanceof DomainError) {
    const messages: Record<string, string> = {
      BUDGET_EXCEEDED: '现有总预算不足，本次未继续执行。',
      AI_NOT_CONFIGURED: '请先配置 AI 模型。', SEARCH_NOT_CONFIGURED: '请先配置检索服务。',
      CREDENTIALS_UNAVAILABLE: '服务凭据尚未配置。', MASTER_KEY_REQUIRED: '服务端主密钥尚未配置。',
      X_CREDITS_DEPLETED: 'X API 余额不足，本次未发布。',
      AI_OUTPUT_TRUNCATED: '模型输出达到长度上限，请在系统设置增加输出上限或缩短要求。',
      AI_OUTPUT_INVALID: '模型返回格式不符合要求，本次内容未进入发布。',
      CONTENT_RESPONSE_INVALID: '内容服务返回的数据格式不符合要求，本次未发布。',
      CONTENT_SERVICE_UNAVAILABLE: '内容服务未按时完成或暂不可用，本次未发布，请检查服务状态。',
      CONTENT_AUTH_FAILED: '内容服务凭据或权限错误，请检查系统设置。',
      CONTENT_CREDITS_DEPLETED: '内容服务供应商余额不足，本次未继续执行。',
      AI_CONTEXT_TOO_LARGE: '检索资料或提示词过长，请缩短后重试。',
    };
    return messages[error.code] ?? '检索、生成或发布服务暂不可用，请检查系统设置。';
  }
  return '任务执行未完成，请核对服务状态。';
}

export interface AutomationOptions {
  store: AutomationStore; engine: AutomationContentEngine; publish: AutomationPublisher; tasks: TaskStore;
  cache: CacheStore; mode: Mode; now?: () => Date; refreshConfiguration?: () => Promise<void>; ensurePublisherReady?: () => Promise<void>;
  scheduler?: Pick<SchedulerService, 'schedule' | 'getByKey'>;
}
export class AutomationService {
  readonly now: () => Date;
  constructor(private readonly options: AutomationOptions) { this.now = options.now ?? (() => new Date()); }
  async listPlans(): Promise<AutoPlan[]> { return this.options.store.listPlans(this.options.mode); }
  async getPlan(id: string): Promise<AutoPlan | null> { return this.options.store.getPlan(id, this.options.mode); }
  async listRuns(options: AutoRunQuery = {}): Promise<AutoRun[]> { return this.options.store.listRuns(this.options.mode, options); }
  private planLock(id: string) { return `auto-plan:${this.options.mode}:${id}`; }
  private async requirePlan(id: string): Promise<AutoPlan> { const plan = await this.getPlan(id); if (!plan || plan.archived) throw new DomainError('NOT_FOUND', 404, '自动发帖计划不存在。'); return plan; }
  private async requireRun(id: string): Promise<AutoRun> { const run = await this.options.store.getRun(id, this.options.mode); if (!run) throw new DomainError('NOT_FOUND', 404, '自动发帖记录不存在。'); return run; }
  async savePlan(input: AutoPlanInput, id?: string): Promise<AutoPlan> {
    const value = validateAutoPlan(input, this.now()), key = id ?? randomUUID();
    return this.options.cache.withLock(this.planLock(key), async () => {
      const existing = id ? await this.requirePlan(id) : null;
      if (value.enabled) await this.options.engine.ensureReady(value);
      if (value.enabled && value.runMode === 'publish') await this.options.ensurePublisherReady?.();
      const now = this.now().toISOString();
      const plan: AutoPlan = { ...value, id: key, mode: this.options.mode, revision: (existing?.revision ?? 0) + 1, archived: false, createdAt: existing?.createdAt ?? now, updatedAt: now };
      if (!await this.options.store.savePlan(plan, existing?.revision)) throw new DomainError('AUTOMATION_CONFLICT', 409, '计划已被其他操作修改，请刷新后重试。');
      if (existing) await this.invalidateRuns(plan.id, value.enabled ? '计划已修改，原排期已失效。' : '计划已暂停，尚未发布的任务已跳过。');
      return plan;
    });
  }
  private async invalidateRuns(planId: string, reason: string) {
    for (const run of await this.listRuns({ planId, limit: 10000 })) if (pendingStatuses.includes(run.status) || (run.status === 'draft' && !run.day.startsWith('trial:'))) {
      const expected = run.status; run.status = 'skipped'; run.reason = reason; run.updatedAt = this.now().toISOString(); await this.options.store.updateRun(run, expected);
    }
  }
  async archivePlan(id: string): Promise<AutoPlan> {
    return this.options.cache.withLock(this.planLock(id), async () => {
      const plan = await this.requirePlan(id); const revision = plan.revision;
      plan.archived = true; plan.enabled = false; plan.revision++; plan.updatedAt = this.now().toISOString();
      if (!await this.options.store.savePlan(plan, revision)) throw new DomainError('AUTOMATION_CONFLICT', 409, '计划已修改，请刷新后重试。');
      await this.invalidateRuns(id, '计划已归档，尚未发布的任务已跳过。'); return plan;
    });
  }
  private blankRun(plan: AutoPlan, day: string, slot: number, scheduledAt: string): AutoRun {
    const now = this.now().toISOString();
    return { id: randomUUID(), planId: plan.id, mode: plan.mode, day, slot, planRevision: plan.revision, scheduledAt, status: 'pending', content: '', topic: '', sources: [], sourceIds: [], checks: [], reason: null, publishedTaskId: null, publishedTweetId: null, attempts: 0, createdAt: now, updatedAt: now };
  }
  async ensureDay(planId: string, day?: string): Promise<AutoRun[]> {
    return this.options.cache.withLock(this.planLock(planId), async () => {
      const plan = await this.requirePlan(planId), target = day ?? automationDay(this.now(), plan.timezone);
      if (!isDay(target)) invalid('排期日期需要使用 YYYY-MM-DD 格式。');
      if (target < plan.startDate || (plan.endDate && target > plan.endDate)) return [];
      const consumed = (await this.listRuns({ planId, day: target, statuses: consumedStatuses, limit: 1000 })).length;
      const current = await this.listRuns({ planId, day: target, planRevision: plan.revision, limit: 1000 });
      let remaining = Math.max(0, plan.dailyCount - consumed - current.filter(row => !consumedStatuses.includes(row.status) && Date.parse(row.scheduledAt) >= this.now().getTime()).length);
      const times = automationTimes(plan, target);
      for (const [slot, scheduledAt] of times.entries()) {
        if (current.some(row => row.slot === slot) || remaining <= 0) continue;
        const row = this.blankRun(plan, target, slot, scheduledAt);
        if (Date.parse(scheduledAt) < this.now().getTime()) { row.status = 'skipped'; row.reason = '发布时间已过，本次不补发。'; }
        await this.options.store.createRun(row); if (row.status !== 'skipped') remaining--;
      }
      return (await this.listRuns({ planId, day: target, limit: 1000 })).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
    });
  }
  async skipRun(id: string): Promise<AutoRun> {
    const run = await this.requireRun(id);
    return this.options.cache.withLock(this.planLock(run.planId), async () => {
      const latest = await this.requireRun(id);
      if (!pendingStatuses.includes(latest.status)) throw new DomainError('AUTOMATION_RUN_LOCKED', 409, '该任务已发送或结束，无法跳过。');
      const expected = latest.status; latest.status = 'skipped'; latest.reason = '已手动跳过。'; latest.updatedAt = this.now().toISOString();
      if (!await this.options.store.updateRun(latest, expected)) throw new DomainError('AUTOMATION_CONFLICT', 409, '任务状态已变化，请刷新后重试。'); return latest;
    });
  }
  async rescheduleRun(id: string, scheduledAt: string): Promise<AutoRun> {
    const run = await this.requireRun(id);
    return this.options.cache.withLock(this.planLock(run.planId), async () => {
      const row = await this.requireRun(id), plan = await this.requirePlan(row.planId), target = new Date(scheduledAt);
      if (!pendingStatuses.includes(row.status) || row.day.startsWith('trial:')) throw new DomainError('AUTOMATION_RUN_LOCKED', 409, '该任务不能调整时间。');
      if (!Number.isFinite(target.getTime()) || target.getTime() <= this.now().getTime() || automationDay(target, plan.timezone) !== row.day) invalid('调整时间必须在原计划日期内且晚于当前时间。');
      const other = await this.listRuns({ planId: row.planId, day: row.day, limit: 1000 });
      if (other.some(item => item.id !== row.id && item.status !== 'skipped' && item.status !== 'failed' && Math.abs(Date.parse(item.scheduledAt) - target.getTime()) < plan.minIntervalMinutes * minute)) invalid('调整后的时间与其他任务小于最短间隔。');
      const expected = row.status; row.scheduledAt = target.toISOString(); row.updatedAt = this.now().toISOString();
      if (row.status === 'researching' || row.status === 'ready') { row.status = 'pending'; row.content = ''; row.topic = ''; row.sources = []; row.sourceIds = []; row.checks = []; row.attempts = 0; row.reason = null; }
      if (!await this.options.store.updateRun(row, expected)) throw new DomainError('AUTOMATION_CONFLICT', 409, '任务状态已变化，请刷新后重试。'); return row;
    });
  }
  async trial(planId: string): Promise<AutoRun> {
    return this.options.cache.withLock(`auto-trial:${this.options.mode}:${planId}`, async () => {
      const plan = await this.requirePlan(planId);
      await this.options.refreshConfiguration?.(); await this.options.engine.ensureReady(plan);
      let run = await this.options.store.createRun(this.blankRun(plan, `trial:${randomUUID()}`, 0, this.now().toISOString()));
      run.status = 'researching'; run.updatedAt = this.now().toISOString(); await this.options.store.updateRun(run, 'pending');
      try { run = await this.prepare(run, plan, 'trial'); }
      catch (error) { run.status = 'failed'; run.reason = reasonFor(error); run.updatedAt = this.now().toISOString(); await this.options.store.updateRun(run, 'researching'); }
      return (await this.options.store.getRun(run.id, this.options.mode))!;
    });
  }
  async generateDay(planId: string, day?: string): Promise<AutoRun[]> {
    const plan = await this.requirePlan(planId), target = day ?? automationDay(this.now(), plan.timezone);
    if (!isDay(target)) invalid('排期日期需要使用 YYYY-MM-DD 格式。');
    return this.options.cache.withLock(`auto-preview:${this.options.mode}:${planId}:${target}`, async () => {
      const rows = await this.ensureDay(planId, target);
      for (const row of rows) await this.options.cache.withLock(`auto-run:${this.options.mode}:${row.id}`, async () => {
        let run = await this.requireRun(row.id);
        const latest = await this.requirePlan(planId);
        if (!['pending', 'researching', 'failed'].includes(run.status) || run.planRevision !== latest.revision || Date.parse(run.scheduledAt) <= this.now().getTime()) return;
        // A live preparation owns this same run lock. Only an explicit manual
        // retry may restart a preparation whose previous owner was interrupted.
        const expected = run.status;
        if (expected === 'researching' || expected === 'failed') {
          run.content = ''; run.topic = ''; run.sources = []; run.sourceIds = []; run.checks = []; run.attempts = 0;
          run.reason = expected === 'researching' ? '正在手动重试上次中断的生成。' : '正在手动重试上次失败的生成。';
        }
        run.status = 'researching'; run.updatedAt = this.now().toISOString();
        if (!await this.options.store.updateRun(run, expected)) return;
        try {
          // Each candidate can consume separate research/model reservations.
          await this.options.refreshConfiguration?.(); await this.options.engine.ensureReady(latest);
          run = await this.prepare(run, latest, 'preview');
        } catch (error) { run.status = 'failed'; run.reason = reasonFor(error); run.updatedAt = this.now().toISOString(); await this.options.store.updateRun(run, 'researching'); }
      });
      return (await this.listRuns({ planId, day: target, limit: 1000 })).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
    });
  }
  private approvalKey(run: AutoRun): string { return `auto-approved-${run.id}`; }
  private async rememberScheduled(run: AutoRun, scheduled: ScheduledPost): Promise<AutoRun> {
    const expected = run.status;
    run.status = 'queued'; run.queuedScheduleId = scheduled.id; run.confirmedAt ??= scheduled.createdAt;
    run.content = scheduled.content; run.scheduledAt = scheduled.scheduledAt;
    run.reason = '已确认，后续发送与取消请在发帖工作台管理。'; run.updatedAt = this.now().toISOString();
    if (!await this.options.store.updateRun(run, expected)) throw new DomainError('AUTOMATION_CONFLICT', 409, '任务状态已变化，请刷新后核对待发送。');
    return run;
  }
  async approveRun(id: string, input: { content?: string; scheduledAt?: string } = {}): Promise<{ run: AutoRun; scheduled: ScheduledPost; queued: boolean }> {
    const scheduler = this.options.scheduler;
    if (!scheduler) throw new DomainError('SCHEDULER_UNAVAILABLE', 503, '排期服务暂不可用。');
    return this.options.cache.withLock(`auto-run:${this.options.mode}:${id}`, async () => {
      const first = await this.requireRun(id);
      return this.options.cache.withLock(this.planLock(first.planId), async () => {
        let run = await this.requireRun(id);
        // The scheduler write can survive a crash before the automation row is saved.
        // Recover it before checking revisions, time, or a newly paused/archived plan.
        const existing = await scheduler.getByKey(this.approvalKey(run));
        if (existing) {
          run = await this.rememberScheduled(run, existing);
          if ((input.content !== undefined && input.content.trim() !== existing.content) || (input.scheduledAt !== undefined && Date.parse(input.scheduledAt) !== Date.parse(existing.scheduledAt))) throw new DomainError('IDEMPOTENCY_CONFLICT', 409, '该内容已确认，修改或取消请在发帖工作台操作。');
          const restored = await scheduler.schedule({ content: existing.content, scheduledAt: existing.scheduledAt, allowUrl: existing.allowUrl, splitUrlToReply: existing.splitUrlToReply, idempotencyKey: existing.idempotencyKey, ...(existing.sourcePosts?.length ? { sourcePosts: existing.sourcePosts } : {}) });
          return { run, ...restored };
        }
        if (run.status !== 'draft' || run.day.startsWith('trial:')) throw new DomainError('AUTOMATION_RUN_LOCKED', 409, '仅待确认的计划草稿可以加入待发送。');
        const plan = await this.requirePlan(run.planId);
        if (run.planRevision !== plan.revision) throw new DomainError('AUTOMATION_CONFLICT', 409, '计划已修改，请重新生成预览。');
        const target = new Date(input.scheduledAt ?? run.scheduledAt);
        if (!Number.isFinite(target.getTime()) || target.getTime() <= this.now().getTime() || automationDay(target, plan.timezone) !== run.day) invalid('确认时间必须在原计划日期内且晚于当前时间。');
        const content = input.content === undefined ? run.content : text(input.content, '正文', 10000);
        const siblings = (await this.listRuns({ planId: run.planId, day: run.day, limit: 1000 })).filter(row => row.id !== run.id);
        if (siblings.filter(row => consumedStatuses.includes(row.status)).length >= plan.dailyCount) invalid('当日篇数已完成，请选择其他日期。');
        if (siblings.some(row => !['skipped', 'failed'].includes(row.status) && Math.abs(Date.parse(row.scheduledAt) - target.getTime()) < plan.minIntervalMinutes * minute)) invalid('确认时间与其他任务小于最短间隔。');
        const recent = await this.recent();
        const previous = await this.listRuns({ planId: plan.id, statuses: ['published'], limit: 200 });
        const failures = this.validateContent({ text: content, topic: run.topic, sourceIds: run.sourceIds, skipReason: null }, run.sources, plan, [...recent.map(row => row.content), ...siblings.filter(row => ['draft', 'queued'].includes(row.status)).map(row => row.content)], previous);
        if (failures.length) throw new DomainError('AUTOMATION_CONTENT_INVALID', 422, failures.join(' '));
        const edited = content !== run.content;
        if (edited) {
          // An old model verdict does not apply to a later human edit.
          run.checks = ['人工编辑并确认', '长度与链接规则通过', '禁词检查通过', '近期内容去重通过', '防御性表达检查通过'];
          run.content = content; run.updatedAt = this.now().toISOString();
          if (!await this.options.store.updateRun(run, 'draft')) throw new DomainError('AUTOMATION_CONFLICT', 409, '任务状态已变化，请刷新后重试。');
        }
        const sourcePosts = [...new Map(run.sources.filter(source => run.sourceIds.includes(source.id) && source.xPost).map(source => [source.xPost!.id, source.xPost!])).values()];
        const result = await scheduler.schedule({ content, scheduledAt: target.toISOString(), allowUrl: plan.allowLinks, splitUrlToReply: false, idempotencyKey: this.approvalKey(run), ...(sourcePosts.length ? { sourcePosts } : {}) });
        return { ...result, run: await this.rememberScheduled(run, result.scheduled) };
      });
    });
  }
  private async recent() {
    // Publication may happen long after task creation; use its latest send/state time.
    return (await this.options.tasks.list(this.options.mode, { statuses: ['published', 'partial'], updatedSince: new Date(this.now().getTime() - 7 * 86400_000).toISOString(), limit: 10000 })).filter(task => task.publishedTweetId);
  }
  private cleanSources(sources: ResearchSource[], plan: AutoPlanInput): ResearchSource[] {
    const seen = new Set<string>();
    const days = plan.useXHotPosts ? (plan.hotPostWindowHours ?? 24) / 24 : { day: 1, week: 7, month: 31, any: Infinity }[plan.recency];
    return sources.filter(source => {
      if (!source || !source.id || typeof source.title !== 'string' || typeof source.content !== 'string' || source.content.trim().length < (source.xPost?.id ? 1 : 40)) return false;
      if (plan.useXHotPosts && (!source.xPost || source.xPost.likes < (plan.hotPostMinLikes ?? 0) || source.xPost.views < (plan.hotPostMinViews ?? 0) || !Number.isFinite(Date.parse(source.xPost.createdAt)) || Date.parse(source.xPost.createdAt) < this.now().getTime() - (plan.hotPostWindowHours ?? 24) * 3600_000)) return false;
      try { const url = new URL(source.url); if (url.protocol !== 'https:' || url.username || url.password || seen.has(url.href)) return false; seen.add(url.href); } catch { return false; }
      if (plan.excludedKeywords.some(word => normalized(source.title + source.content).includes(normalized(word)))) return false;
      if (source.publishedAt) { const date = Date.parse(source.publishedAt); if (!Number.isFinite(date) || date > this.now().getTime() + 86400_000 || date < this.now().getTime() - days * 86400_000) return false; }
      return true;
    }).slice(0, 8).map(source => ({ ...source, id: source.id.slice(0, 100), title: source.title.slice(0, 500), content: source.content.slice(0, 12000) }));
  }
  private validateContent(generated: GeneratedPost, sources: ResearchSource[], plan: AutoPlanInput, recent: string[], previous: AutoRun[]): string[] {
    const failures: string[] = [], content = generated.text, flat = normalized(content);
    const parsed = analyzePostText(content);
    if (!content.trim() || !parsed.valid || parsed.weightedLength > plan.maxWeightedLength) failures.push('正文为空或超过发布长度。');
    if (!plan.allowLinks && parsed.hasUrl) failures.push('计划未允许正文链接。');
    const blocked = [...plan.forbiddenWords, ...plan.excludedKeywords, ...plan.forbiddenTopics].find(word => flat.includes(normalized(word)));
    if (blocked) failures.push('正文命中禁词或排除关键词。');
    if (defensive.test(flat)) failures.push('正文含防御性描述或模板免责声明。');
    if (!generated.sourceIds.length || generated.sourceIds.some(id => !sources.some(source => source.id === id))) failures.push('正文缺少有效的检索来源。');
    if (recent.some(value => similar(content, value))) failures.push('与近期已发布内容过于相似。');
    const currentUrls = new Set(sources.filter(source => generated.sourceIds.includes(source.id)).map(source => source.url));
    if (previous.some(run => run.status === 'published' && compact(run.topic) === compact(generated.topic) && currentUrls.size > 0 && [...currentUrls].every(url => run.sources.some(source => source.url === url)))) failures.push('选题及取材与近期已发布记录重复。');
    if (/(?:今天|今日|刚刚|最新)/.test(content) && !sources.filter(source => generated.sourceIds.includes(source.id)).some(source => source.publishedAt && Date.parse(source.publishedAt) > this.now().getTime() - 86400_000)) failures.push('时效性表达缺少近期日期来源。');
    return failures;
  }
  private async prepare(run: AutoRun, plan: AutoPlan, execution: 'trial' | 'preview' | 'scheduled'): Promise<AutoRun> {
    const trial = execution === 'trial';
    const recent = await this.recent();
    const candidates = trial ? [] : (await this.listRuns({ planId: plan.id, day: run.day, statuses: ['draft', 'queued'], limit: 1000 })).filter(row => row.id !== run.id);
    const recentContent = [...candidates.map(row => row.content), ...recent.map(row => row.content)];
    const recentPosts = recentContent.slice(0, 20).map(content => content.slice(0, 180));
    const keyword = plan.keywords[run.slot % Math.max(1, plan.keywords.length)] ?? plan.prompt;
    const queryPlan = { ...plan, keywords: plan.keywords.length ? [keyword, ...plan.keywords.filter(item => item !== keyword)] : [] };
    const queries = this.options.engine.queries ? await this.options.engine.queries({ plan: queryPlan, recentPosts }) : [keyword];
    const rawSources: ResearchSource[] = [];
    for (const query of [...new Set(queries.map(value => value.trim()).filter(Boolean))].slice(0, 2)) {
      if (plan.useXHotPosts) {
        if (!this.options.engine.hotPosts) throw new DomainError('SEARCH_NOT_CONFIGURED', 503, 'X 热帖检索服务尚未配置。');
        rawSources.push(...await this.options.engine.hotPosts({ plan, query: query.slice(0, 128), maxResults: 5 }));
      } else rawSources.push(...await this.options.engine.search({ query: query.slice(0, 128), language: plan.language, recency: plan.recency, maxResults: 5 }));
    }
    const sources = this.cleanSources(rawSources, plan).map((source, index) => ({ ...source, id: `source-${index + 1}` }));
    run.sources = sources;
    if (!sources.length) { run.status = 'skipped'; run.reason = '检索资料不足或不符合时间、排除条件，本次跳过。'; run.updatedAt = this.now().toISOString(); await this.options.store.updateRun(run, 'researching'); return run; }
    const previous = (await this.listRuns({ planId: plan.id, statuses: ['published'], limit: 200 })).filter(row => Date.parse(row.createdAt) > this.now().getTime() - 7 * 86400_000);
    let feedback: string[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const generated = await this.options.engine.generate({ plan, sources, recentPosts, revisionFeedback: feedback });
      run.attempts++;
      if (generated.skipReason) { run.status = 'skipped'; run.reason = generated.skipReason.slice(0, 500); break; }
      generated.text = generated.text.trim();
      const missingTags = plan.hashtags.filter(tag => !generated.text.includes('#' + tag));
      if (missingTags.length) generated.text += ' ' + missingTags.map(tag => '#' + tag).join(' ');
      feedback = this.validateContent(generated, sources, plan, recentContent, previous);
      if (!feedback.length) {
        const review = await this.options.engine.review({ plan, sources, generated });
        if (!review.approved) feedback = review.reasons.length ? review.reasons.slice(0, 8).map(reason => reason.slice(0, 300)) : ['内容复核未通过。'];
      }
      if (feedback.length) { run.checks = feedback; continue; }
      run.content = generated.text.trim(); run.topic = generated.topic.slice(0, 200); run.sourceIds = [...new Set(generated.sourceIds)];
      run.checks = ['来源校验通过', '长度与链接规则通过', '禁词检查通过', '近期内容去重通过', '口语风格与防御性表达检查通过', 'AI 内容复核通过'];
      run.status = execution !== 'scheduled' || plan.runMode !== 'publish' ? 'draft' : 'ready'; run.reason = trial ? '试运行完成，未加入发布队列。' : execution === 'preview' || plan.runMode === 'review' ? '预览已生成，确认后进入待发送。' : plan.runMode === 'draft' ? '已按计划生成草稿。' : null;
      break;
    }
    if (run.status === 'researching') { run.status = 'skipped'; run.reason = `重写后仍未通过检查：${feedback.join(' ')}`.slice(0, 700); }
    run.updatedAt = this.now().toISOString();
    return this.options.cache.withLock(this.planLock(plan.id), async () => {
      const latestPlan = await this.getPlan(plan.id);
      if (!latestPlan || latestPlan.archived || latestPlan.revision !== plan.revision || (execution === 'scheduled' && !latestPlan.enabled)) { run.status = 'skipped'; run.reason = '计划已暂停或修改，生成结果未发布。'; }
      if (!trial && run.status === 'draft') {
        const used = (await this.listRuns({ planId: run.planId, day: run.day, statuses: consumedStatuses, limit: 1000 })).filter(row => row.id !== run.id);
        if (used.length >= plan.dailyCount) { run.status = 'skipped'; run.reason = '当日篇数已完成，本次跳过。'; }
      }
      await this.options.store.updateRun(run, 'researching'); return run;
    });
  }
  private async recoverPublishing(run: AutoRun): Promise<void> {
    const task = await this.options.tasks.getByKey(`auto-run-${run.id}`);
    if (task) {
      run.publishedTaskId = task.id; run.publishedTweetId = task.publishedTweetId;
      run.status = task.status === 'published' ? 'published' : task.status === 'failed' ? 'failed' : 'uncertain';
      run.reason = run.status === 'uncertain' ? '发送结果需要核对，任务不会自动重发。' : run.status === 'failed' ? '发布未完成，请查看发布记录。' : null;
    } else { run.status = 'uncertain'; run.reason = '上次发送过程被中断，需要核对账号记录；任务不会自动重发。'; }
    run.updatedAt = this.now().toISOString(); await this.options.store.updateRun(run, 'publishing');
  }
  private async publishReady(run: AutoRun): Promise<void> {
    await this.options.cache.withLock(`auto-publish:${this.options.mode}`, () => this.options.cache.withLock(this.planLock(run.planId), async () => {
      const row = await this.requireRun(run.id), plan = await this.getPlan(row.planId);
      if (row.status !== 'ready') return;
      if (!plan || !plan.enabled || plan.archived || plan.revision !== row.planRevision) { row.status = 'skipped'; row.reason = '计划已暂停或修改，本次未发布。'; }
      else if (this.now().getTime() - Date.parse(row.scheduledAt) > lateTolerance) { row.status = 'skipped'; row.reason = '发布时间已过，本次不补发。'; }
      else {
        const used = (await this.listRuns({ planId: row.planId, day: row.day, statuses: consumedStatuses, limit: 1000 })).filter(item => item.id !== row.id);
        const tasks = await this.options.tasks.list(this.options.mode, { statuses: ['published', 'partial', 'publishing', 'uncertain'], updatedSince: new Date(this.now().getTime() - plan.minIntervalMinutes * minute).toISOString(), limit: 10000 });
        const recentTasks = await this.recent();
        const previous = (await this.listRuns({ planId: plan.id, statuses: ['published'], limit: 200 })).filter(item => Date.parse(item.createdAt) >= this.now().getTime() - 7 * 86400_000);
        const finalChecks = this.validateContent({ text: row.content, topic: row.topic, sourceIds: row.sourceIds, skipReason: null }, row.sources, plan, recentTasks.map(task => task.content), previous);
        if (used.length >= plan.dailyCount) { row.status = 'skipped'; row.reason = '当日篇数已完成，本次跳过。'; }
        else if (finalChecks.length) { row.status = 'skipped'; row.reason = `发布前复查未通过：${finalChecks.join(' ')}`.slice(0, 700); row.checks = finalChecks; }
        else if (tasks.some(task => this.now().getTime() - Date.parse(task.updatedAt) < plan.minIntervalMinutes * minute)) { row.status = 'skipped'; row.reason = '与账号最近发布内容小于最短间隔，本次跳过。'; }
        else {
          row.status = 'publishing'; row.updatedAt = this.now().toISOString();
          if (!await this.options.store.updateRun(row, 'ready')) return;
          try {
            const task = await this.options.publish.publish({ content: row.content, allowUrl: plan.allowLinks, splitUrlToReply: false, idempotencyKey: `auto-run-${row.id}` });
            row.publishedTaskId = task.id; row.publishedTweetId = task.publishedTweetId;
            row.status = task.status === 'published' ? 'published' : task.status === 'failed' ? 'failed' : 'uncertain';
            row.reason = row.status === 'published' ? null : row.status === 'uncertain' ? '发送结果需要核对，任务不会自动重发。' : '发布未完成，请查看发布记录。';
          } catch (error) {
            const task = await this.options.tasks.getByKey(`auto-run-${row.id}`);
            if (task?.publishedTweetId) { row.publishedTaskId = task.id; row.publishedTweetId = task.publishedTweetId; row.status = task.status === 'published' ? 'published' : 'uncertain'; row.reason = row.status === 'published' ? null : '部分发送结果需要核对，任务不会自动重发。'; }
            else { row.status = error instanceof DomainError && ['BUDGET_EXCEEDED', 'CREDENTIALS_UNAVAILABLE', 'MASTER_KEY_REQUIRED', 'X_CREDITS_DEPLETED'].includes(error.code) ? 'failed' : 'uncertain'; row.reason = row.status === 'failed' ? reasonFor(error) : '发送结果需要核对，任务不会自动重发。'; }
          }
          row.updatedAt = this.now().toISOString(); await this.options.store.updateRun(row, 'publishing'); return;
        }
      }
      row.updatedAt = this.now().toISOString(); await this.options.store.updateRun(row, 'ready');
    }));
  }
  private async processRun(id: string): Promise<void> {
    await this.options.cache.withLock(`auto-run:${this.options.mode}:${id}`, async () => {
      let run = await this.requireRun(id);
      if (run.day.startsWith('trial:')) return;
      if (run.status === 'publishing') { await this.recoverPublishing(run); return; }
      const plan = await this.getPlan(run.planId);
      if (!plan || !plan.enabled || plan.archived || plan.revision !== run.planRevision || !pendingStatuses.includes(run.status)) return;
      if (this.now().getTime() - Date.parse(run.scheduledAt) > lateTolerance) { const expected = run.status; run.status = 'skipped'; run.reason = '发布时间已过，本次不补发。'; run.updatedAt = this.now().toISOString(); await this.options.store.updateRun(run, expected); return; }
      if (run.status === 'researching') { run.status = 'skipped'; run.reason = '上次生成过程被中断，本次不重复调用服务。'; run.updatedAt = this.now().toISOString(); await this.options.store.updateRun(run, 'researching'); return; }
      if (run.status === 'pending' && Date.parse(run.scheduledAt) - generationLead <= this.now().getTime()) {
        run.status = 'researching'; run.updatedAt = this.now().toISOString();
        if (!await this.options.store.updateRun(run, 'pending')) return;
        try { if (plan.runMode === 'publish') await this.options.ensurePublisherReady?.(); await this.options.engine.ensureReady(plan); run = await this.prepare(run, plan, 'scheduled'); }
        catch (error) { run.status = 'failed'; run.reason = reasonFor(error); run.updatedAt = this.now().toISOString(); await this.options.store.updateRun(run, 'researching'); return; }
      }
      if (run.status === 'ready' && Date.parse(run.scheduledAt) <= this.now().getTime()) await this.publishReady(run);
    });
  }
  async tick(): Promise<void> {
    await this.options.refreshConfiguration?.();
    if (this.options.scheduler) for (const candidate of await this.listRuns({ statuses: ['draft', 'skipped'], limit: 1000 })) {
      if (candidate.day.startsWith('trial:')) continue;
      await this.options.cache.withLock(`auto-run:${this.options.mode}:${candidate.id}`, async () => {
        const run = await this.requireRun(candidate.id), scheduled = await this.options.scheduler!.getByKey(this.approvalKey(run));
        if (scheduled && run.status !== 'queued') await this.rememberScheduled(run, scheduled);
      });
    }
    for (const run of await this.listRuns({ statuses: ['publishing'], limit: 1000 })) await this.processRun(run.id);
    for (const plan of await this.listPlans()) {
      if (!plan.enabled || plan.archived) continue;
      try {
        const day = automationDay(this.now(), plan.timezone);
        await this.ensureDay(plan.id, day); await this.ensureDay(plan.id, shiftDay(day, 1));
        const runs = (await this.listRuns({ planId: plan.id, statuses: pendingStatuses, scheduledBefore: new Date(this.now().getTime() + generationLead).toISOString(), limit: 1000 })).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
        for (const run of runs) await this.processRun(run.id);
      } catch { /* Durable state is retained; the next tick can inspect it safely. */ }
    }
  }
}

export class AutoRunner {
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;
  private closing = false;
  private starting?: Promise<void>;
  constructor(private readonly service: AutomationService, private readonly options: { intervalMs?: number } = {}) {}
  private async tick(): Promise<void> { if (this.pending || this.closing) return this.pending; this.pending = this.service.tick(); try { await this.pending; } finally { this.pending = undefined; } }
  async start(): Promise<void> {
    if (this.starting) return this.starting;
    if (this.timer) return;
    this.closing = false;
    this.starting = (async () => { await this.tick(); if (!this.closing && !this.timer) { this.timer = setInterval(() => { void this.tick().catch(() => undefined); }, this.options.intervalMs ?? 15000); this.timer.unref(); } })();
    try { await this.starting; } finally { this.starting = undefined; }
  }
  async close(): Promise<void> { this.closing = true; if (this.timer) clearInterval(this.timer); this.timer = undefined; await this.pending?.catch(() => undefined); }
}
