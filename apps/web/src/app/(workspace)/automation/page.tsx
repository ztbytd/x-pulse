'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, ExternalLink, Info, Pause, Play, Plus, RefreshCw, Save, Sparkles } from 'lucide-react';
import { api, post, errorMessage } from '../../../lib/api';
import type { AiModelSettings, AutoPlan, AutoPlanInput, AutoRun, ResearchSettings } from '../../../lib/automation-types';
import { safeHttpUrl } from '../../../lib/format';
import { ErrorNotice, Loading, PageHeading } from '../../../components/ui';
import { SourcePostPreview } from '../../../components/source-post-preview';
import type { ScheduledPost, Settings } from '../../../lib/types';
import { useI18n } from '../../../i18n';
import styles from './automation.module.css';

const statusNames: Record<string, string> = { pending: '待准备', researching: '正在取材', ready: '待发布', publishing: '正在发布', published: '已发布', draft: '待确认', queued: '已加入待发送', skipped: '已跳过', failed: '未完成', uncertain: '待核对' };
const modeNames = { review: '确认后排期', publish: '自动发布', draft: '仅生成草稿' };
const scheduleNames = { fixed: '指定时刻', interval: '固定间隔', random: '时段内随机' };
const validationReasons = new Set(['正文为空或超过发布长度。', '计划未允许正文链接。', '正文命中禁词或排除关键词。', '正文含防御性描述或模板免责声明。', '正文缺少有效的检索来源。', '与近期已发布内容过于相似。', '选题及取材与近期已发布记录重复。', '时效性表达缺少近期日期来源。', '内容复核未通过。']);
type TextFields = { keywordsText: string; fixedTimesText: string; hashtagsText: string; forbiddenWordsText: string; excludedKeywordsText: string; forbiddenTopicsText: string };
type PlanForm = AutoPlanInput & TextFields;
const defaultPrompt = '围绕关键词检索近期资料，用自然、口语化的表达分享有依据的观察。直接写事实、观点和理由，不写防御性描述、自我辩护或套话。';
const splitLines = (value: string) => [...new Set(value.split(/[\n,，]+/).map(item => item.trim()).filter(Boolean))];
function localDay(timezone = 'Asia/Shanghai') {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)!.value).join('-');
}
function planInput(plan: AutoPlan): AutoPlanInput {
  const { id, mode, revision, archived, createdAt, updatedAt, ...input } = plan;
  return input;
}
function formFor(input?: AutoPlanInput, prompt = defaultPrompt): PlanForm {
  const value: AutoPlanInput = input ?? { name: '', keywords: [], prompt, enabled: false, dailyCount: 3, timezone: 'Asia/Shanghai', startDate: localDay(), endDate: null, scheduleMode: 'random', fixedTimes: ['10:00', '15:00', '20:00'], windowStart: '10:00', windowEnd: '22:00', intervalMinutes: 180, minIntervalMinutes: 180, language: 'zh-CN', maxWeightedLength: 280, allowLinks: false, hashtags: [], forbiddenWords: [], excludedKeywords: [], forbiddenTopics: [], runMode: 'review', recency: 'day' };
  return { ...value, runMode: input?.runMode ?? 'review', useXHotPosts: value.useXHotPosts ?? false, hotPostWindowHours: value.hotPostWindowHours ?? 24, hotPostMinLikes: value.hotPostMinLikes ?? 100, hotPostMinViews: value.hotPostMinViews ?? 1000, keywordsText: value.keywords.join('\n'), fixedTimesText: value.fixedTimes.join(', '), hashtagsText: value.hashtags.join(' '), forbiddenWordsText: value.forbiddenWords.join('\n'), excludedKeywordsText: value.excludedKeywords.join('\n'), forbiddenTopicsText: value.forbiddenTopics.join('\n') };
}
function formInput(form: PlanForm): AutoPlanInput {
  const { keywordsText, fixedTimesText, hashtagsText, forbiddenWordsText, excludedKeywordsText, forbiddenTopicsText, ...input } = form;
  return { ...input, keywords: splitLines(keywordsText), fixedTimes: fixedTimesText.split(/[\s,，]+/).filter(Boolean), hashtags: hashtagsText.split(/[\s,，]+/).filter(Boolean), forbiddenWords: splitLines(forbiddenWordsText), excludedKeywords: splitLines(excludedKeywordsText), forbiddenTopics: splitLines(forbiddenTopicsText) };
}
function timeLabel(value: string, timezone: string, locale: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  try { return new Intl.DateTimeFormat(locale, { timeZone: timezone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(date); }
  catch { return date.toLocaleString(locale); }
}
function browserDateTime(value: string) {
  const date = new Date(value);
  const pad = (number: number) => String(number).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + 'T' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}
function Field({ label, children, wide = false, full = false }: { label: string; children: ReactNode; wide?: boolean; full?: boolean }) {
  return <label className={styles.field + (wide ? ' ' + styles.wide : '') + (full ? ' ' + styles.full : '')}><span>{label}</span>{children}</label>;
}

export default function AutomationPage() {
  const { t, locale, number } = useI18n('automation');
  function systemMessage(value: string): string {
    for (const prefix of ['重写后仍未通过检查：', '发布前复查未通过：']) {
      if (!value.startsWith(prefix)) continue;
      const detail = value.slice(prefix.length);
      const reasons = detail.split(' ');
      return t(prefix + '{reason}', { reason: reasons.every(reason => validationReasons.has(reason)) ? reasons.map(reason => t(reason)).join(' ') : detail });
    }
    return t(value);
  }
  const client = useQueryClient();
  const [selectedId, setSelectedId] = useState('');
  const [day, setDay] = useState(localDay());
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<PlanForm>(() => formFor(undefined, t(defaultPrompt)));
  const [notice, setNotice] = useState<{ error: boolean; message: string; params?: Record<string, string | number> } | null>(null);
  const [preview, setPreview] = useState<AutoRun | null>(null);
  const [trialPreview, setTrialPreview] = useState(false);
  const [previewVisit, setPreviewVisit] = useState(0);
  const previewRegion = useRef<HTMLElement>(null);
  const noticeRegion = useRef<HTMLDivElement>(null);
  const [adjusting, setAdjusting] = useState<AutoRun | null>(null);
  const [newTime, setNewTime] = useState('');
  const [candidateContent, setCandidateContent] = useState('');
  const [candidateTime, setCandidateTime] = useState('');
  const plans = useQuery({ queryKey: ['automation', 'plans'], queryFn: () => api<{ plans: AutoPlan[] }>('/automation/plans'), refetchInterval: 15000 });
  const visiblePlans = plans.data?.plans.filter(plan => !plan.archived) ?? [];
  const selected = visiblePlans.find(plan => plan.id === selectedId) ?? visiblePlans[0];
  const runs = useQuery({ queryKey: ['automation', 'runs', selected?.id, day], queryFn: () => api<{ runs: AutoRun[] }>('/automation/runs?' + new URLSearchParams({ planId: selected!.id, day })), enabled: Boolean(selected), refetchInterval: 15000 });
  const readiness = useQuery({ queryKey: ['automation', 'readiness'], queryFn: async () => {
    const [ai, search, settings] = await Promise.all([api<{ settings: AiModelSettings }>('/settings/ai'), api<{ settings: ResearchSettings }>('/settings/search'), api<Settings>('/settings')]);
    return { ai: ai.settings.configured, web: search.settings.providers[search.settings.provider].configured, x: settings.credentialsConfigured.twitterapi_io };
  } });
  const readyFor = (plan?: Pick<AutoPlanInput, 'useXHotPosts'>) => Boolean(readiness.data?.ai && (plan?.useXHotPosts ? readiness.data.x : readiness.data?.web));
  const currentRuns = runs.data?.runs ?? [];
  const currentPreview = preview ? currentRuns.find(run => run.id === preview.id) ?? preview : currentRuns.find(run => Boolean(run.content)) ?? null;
  const canApprove = Boolean(currentPreview && !trialPreview && !currentPreview.id.startsWith('trial:') && currentPreview.status === 'draft' && currentPreview.content);
  useEffect(() => { setCandidateContent(currentPreview?.content ?? ''); setCandidateTime(currentPreview ? browserDateTime(currentPreview.scheduledAt) : ''); }, [currentPreview?.id, currentPreview?.updatedAt]);
  useEffect(() => { if (selected) setDay(localDay(selected.timezone)); }, [selected?.id]);
  useEffect(() => { setPreview(null); setTrialPreview(false); setAdjusting(null); }, [selected?.id, day]);
  useEffect(() => {
    if (!previewVisit || !previewRegion.current) return;
    previewRegion.current.focus({ preventScroll: true });
    previewRegion.current.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }, [previewVisit]);
  useEffect(() => { if (notice?.error && noticeRegion.current) { noticeRegion.current.focus({ preventScroll: true }); noticeRegion.current.scrollIntoView({ block: 'start', behavior: 'smooth' }); } }, [notice]);
  function reveal(run: AutoRun, isTrial = false) { setPreview(run); setTrialPreview(isTrial); setPreviewVisit(previous => previous + 1); }
  function update<K extends keyof PlanForm>(key: K, value: PlanForm[K]) { setForm(previous => ({ ...previous, [key]: value })); }
  async function changed() { await client.invalidateQueries({ queryKey: ['automation'] }); await client.invalidateQueries({ queryKey: ['billing'] }); }
  function fail(error: unknown) { setNotice({ error: true, message: errorMessage(error) }); }
  const save = useMutation({ mutationFn: (input: AutoPlanInput) => editing === 'new' ? post<{ plan: AutoPlan }>('/automation/plans', input) : api<{ plan: AutoPlan }>('/automation/plans/' + editing, { method: 'PUT', body: JSON.stringify(input) }), onSuccess: async result => {
    setSelectedId(result.plan.id); setDay(localDay(result.plan.timezone)); setEditing(null); await changed(); setNotice({ error: false, message: result.plan.enabled ? '计划已保存并启用。' : '计划已保存，当前暂停。' });
  }, onError: fail });
  const toggle = useMutation({ mutationFn: (plan: AutoPlan) => api<{ plan: AutoPlan }>('/automation/plans/' + plan.id, { method: 'PUT', body: JSON.stringify({ ...planInput(plan), enabled: !plan.enabled }) }), onSuccess: async result => { await changed(); setNotice({ error: false, message: result.plan.enabled ? '计划已启用。' : '计划已暂停。已确认的待发送排期可在发帖工作台管理。' }); }, onError: fail });
  const archive = useMutation({ mutationFn: (id: string) => api('/automation/plans/' + id, { method: 'DELETE' }), onSuccess: async () => { setPreview(null); await changed(); setNotice({ error: false, message: '计划已归档，已发布帖子可在发帖工作台的发布记录中查看。' }); }, onError: fail });
  const createDay = useMutation({ mutationFn: () => post<{ runs: AutoRun[] }>('/automation/plans/' + selected!.id + '/preview-day', { day }), onSuccess: async () => { await changed(); setNotice({ error: false, message: '当日排期已生成，刷新页面会保留这些时间。' }); }, onError: fail });
  const generateDay = useMutation({ mutationFn: () => post<{ runs: AutoRun[] }>('/automation/plans/' + selected!.id + '/generate-day', { day }), onSuccess: async result => {
    const candidate = result.runs.find(run => run.status === 'draft' && run.content);
    if (candidate) reveal(candidate);
    await changed(); setNotice({ error: false, message: candidate ? '候选稿已保存。查看正文与来源，确认后加入待发送。' : '本次没有生成候选稿，请查看任务状态与检查结果。' });
  }, onError: fail });
  const approve = useMutation({ mutationFn: () => post<{ run: AutoRun; scheduled: ScheduledPost; queued: boolean }>('/automation/runs/' + currentPreview!.id + '/approve', { content: candidateContent, scheduledAt: new Date(candidateTime).toISOString() }), onSuccess: async result => {
    setPreview(result.run); setTrialPreview(false); await changed(); await client.invalidateQueries({ queryKey: ['scheduled'] }); setNotice({ error: false, message: '已确认并加入发帖工作台的待发送队列。' });
  }, onError: fail });
  const trial = useMutation({ mutationFn: (id: string) => post<{ run: AutoRun }>('/automation/plans/' + id + '/trial', {}), onSuccess: async result => {
    reveal(result.run, true); await changed();
    if (result.run.status === 'draft') setNotice({ error: false, message: '试运行已生成草稿，未发布。' });
    else if (result.run.status === 'skipped') setNotice({ error: false, message: '本次试运行已跳过。{reason}', params: { reason: result.run.reason ?? '资料或内容未通过检查。' } });
    else setNotice({ error: true, message: '试运行未完成。{reason}', params: { reason: result.run.reason ?? '请查看检查结果和服务配置。' } });
  }, onError: fail });
  const skip = useMutation({ mutationFn: (id: string) => post<{ run: AutoRun }>('/automation/runs/' + id + '/skip', {}), onSuccess: async result => { setPreview(result.run); setTrialPreview(false); await changed(); }, onError: fail });
  const reschedule = useMutation({ mutationFn: () => api<{ run: AutoRun }>('/automation/runs/' + adjusting!.id, { method: 'PATCH', body: JSON.stringify({ scheduledAt: new Date(newTime).toISOString() }) }), onSuccess: async result => { setAdjusting(null); setPreview(result.run); setTrialPreview(false); await changed(); setNotice({ error: false, message: '本次发布时间已调整。' }); }, onError: fail });
  const busy = save.isPending || toggle.isPending || archive.isPending || createDay.isPending || generateDay.isPending || approve.isPending || trial.isPending || skip.isPending || reschedule.isPending;
  function select(plan: AutoPlan) { setSelectedId(plan.id); setDay(localDay(plan.timezone)); }
  function edit(plan?: AutoPlan) { setForm(formFor(plan ? planInput(plan) : undefined, t(defaultPrompt))); setEditing(plan?.id ?? 'new'); setNotice(null); }
  function enable(plan: AutoPlan) {
    if (!plan.enabled && plan.runMode === 'publish' && !window.confirm(t('启用后，系统将按此计划自动向已授权的 X 账号发布。确认启用？'))) return;
    toggle.mutate(plan);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const input = formInput(form);
    if (!input.keywords.length && !input.prompt.trim()) { setNotice({ error: true, message: '请填写关键词或内容提示词。' }); return; }
    for (const [values, maximum, length, label] of [[input.keywords, 30, 120, '关键词'], [input.hashtags, 5, 40, '话题标签'], [input.forbiddenWords, 200, 100, '禁词'], [input.excludedKeywords, 100, 120, '排除关键词'], [input.forbiddenTopics, 50, 200, '禁止话题']] as const) {
      if (values.length > maximum || values.some(value => value.length > length)) { setNotice({ error: true, message: '{label}最多 {maximum} 项，每项最多 {length} 字符。', params: { label, maximum, length } }); return; }
    }
    if (input.scheduleMode === 'fixed' && (input.fixedTimes.length !== input.dailyCount || input.fixedTimes.some(value => !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)))) { setNotice({ error: true, message: '请按 HH:mm 填写与每天篇数一致的指定时刻。' }); return; }
    try { new Intl.DateTimeFormat(locale, { timeZone: input.timezone }).format(new Date()); } catch { setNotice({ error: true, message: '请输入有效时区，例如 Asia/Shanghai 或 UTC。' }); return; }
    if (input.enabled && input.runMode === 'publish' && !window.confirm(t('保存后，系统将按此计划自动向已授权的 X 账号发布。确认保存并启用？'))) return;
    save.mutate(input);
  }

  return <>
    <div className={styles.pageHeader}><PageHeading title={t('自动发帖')} action={<button className="button button-primary" type="button" onClick={() => edit()} disabled={busy}><Plus size={14}/>{t('新建计划')}</button>}/></div>
    {notice && <div ref={noticeRegion} tabIndex={-1} className={'notice ' + (notice.error ? 'notice-error' : 'notice-info') + ' ' + styles.notice} role="status"><Info size={15}/><span>{t(notice.message, Object.fromEntries(Object.entries(notice.params ?? {}).map(([key, value]) => [key, typeof value === 'string' ? key === 'reason' ? systemMessage(value) : t(value) : number(value)])))}</span></div>}
    {readiness.data && !readyFor(editing ? form : selected) && <div className={'notice notice-info ' + styles.notice}><Info size={15}/><span>{t('请先保存 AI 模型与{service}，再生成内容和启用计划。', { service: t((editing ? form : selected)?.useXHotPosts ? 'X 读取 API Key' : '检索服务') })} <Link href="/settings">{t('系统设置')}</Link></span></div>}
    {readiness.error && <ErrorNotice message={errorMessage(readiness.error)} retry={() => void readiness.refetch()}/>}
    {editing && <section className={'panel ' + styles.formPanel} aria-labelledby="plan-editor-title">
      <div className={styles.heading}><h2 id="plan-editor-title">{editing === 'new' ? t('新建计划') : t('编辑计划')}</h2><button className="text-button" type="button" onClick={() => setEditing(null)} disabled={save.isPending}>{t('取消编辑')}</button></div>
      <form onSubmit={submit}>
        <fieldset disabled={save.isPending} className={styles.fieldset}>
          <div className={styles.formGrid}>
            <Field label={t('计划名称')} wide><input value={form.name} onChange={event => update('name', event.target.value)} maxLength={80} required/></Field>
            <Field label={t('每天篇数')}><input type="number" min={1} max={20} value={form.dailyCount} onChange={event => update('dailyCount', Number(event.target.value))} required/></Field>
            <Field label={t('执行方式')}><select value={form.runMode} onChange={event => update('runMode', event.target.value as AutoPlanInput['runMode'])}><option value="review">{t('确认后排期')}</option><option value="publish">{t('自动发布')}</option><option value="draft">{t('仅生成草稿')}</option></select></Field>
            <Field label={t('时间安排')}><select aria-label={t('时间安排')} value={form.scheduleMode} onChange={event => update('scheduleMode', event.target.value as AutoPlanInput['scheduleMode'])}><option value="fixed">{t('指定时刻')}</option><option value="interval">{t('固定间隔')}</option><option value="random">{t('时段内随机')}</option></select></Field>
            <Field label={t('时区')}><input value={form.timezone} onChange={event => update('timezone', event.target.value)} list="automation-timezones" required/><datalist id="automation-timezones">{['Asia/Shanghai', 'UTC', 'Asia/Tokyo', 'America/New_York', 'Europe/London'].map(zone => <option key={zone} value={zone}/>)}</datalist></Field>
            <Field label={t('生效日期')}><input type="date" value={form.startDate} onChange={event => update('startDate', event.target.value)} required/></Field>
            <Field label={t('结束日期（可选）')}><input type="date" min={form.startDate} value={form.endDate ?? ''} onChange={event => update('endDate', event.target.value || null)}/></Field>
            {form.scheduleMode === 'fixed' ? <Field label={t('发布时间')} wide><input value={form.fixedTimesText} onChange={event => update('fixedTimesText', event.target.value)} placeholder="10:00, 15:00, 20:00" required/><small>{t('填写与每天篇数一致的时刻，以逗号分隔。')}</small></Field> : <>
              <Field label={t('时段开始')}><input type="time" value={form.windowStart} onChange={event => update('windowStart', event.target.value)} required/></Field>
              <Field label={t('时段结束')}><input type="time" value={form.windowEnd} onChange={event => update('windowEnd', event.target.value)} required/></Field>
            </>}
            {form.scheduleMode === 'interval' && <Field label={t('固定间隔（分钟）')}><input type="number" min={1} max={1440} value={form.intervalMinutes} onChange={event => update('intervalMinutes', Number(event.target.value))} required/></Field>}
            <Field label={t('最短间隔（分钟）')}><input type="number" min={1} max={1440} value={form.minIntervalMinutes} onChange={event => update('minIntervalMinutes', Number(event.target.value))} required/></Field>
            <Field label={t('关键词')} full><textarea aria-label={t('关键词')} rows={2} value={form.keywordsText} onChange={event => update('keywordsText', event.target.value)} placeholder={t('每行一个关键词，或用逗号分隔')}/><small>{t('内容方向由关键词与提示词决定。')}</small></Field>
            <Field label={t('内容提示词')} full><textarea aria-label={t('内容提示词')} rows={4} value={form.prompt} onChange={event => update('prompt', event.target.value)} maxLength={6000}/><small>{t('写清你关注的角度、表达习惯和不希望出现的内容。')}</small></Field>
            <div className={styles.inline + ' ' + styles.full}><label><input type="checkbox" checked={form.useXHotPosts ?? false} onChange={event => update('useXHotPosts', event.target.checked)}/>{t('筛选 X 热帖生成')}</label><span className={styles.hint}>{t('根据关键词筛选热帖作为取材来源。')}</span></div>
            {form.useXHotPosts && <>
              <Field label={t('热帖时间范围')}><select value={form.hotPostWindowHours} onChange={event => update('hotPostWindowHours', Number(event.target.value) as 24 | 168)}><option value={24}>{t('近 24 小时')}</option><option value={168}>{t('近 7 天')}</option></select></Field>
              <Field label={t('最低点赞')}><input type="number" min={0} max={1000000000} value={form.hotPostMinLikes} onChange={event => update('hotPostMinLikes', Number(event.target.value))}/></Field>
              <Field label={t('最低浏览')}><input type="number" min={0} max={1000000000} value={form.hotPostMinViews} onChange={event => update('hotPostMinViews', Number(event.target.value))}/></Field>
            </>}
          </div>
          <details className={styles.advanced}>
            <summary>{t('内容与过滤规则')}</summary>
            <div className={styles.formGrid}>
              <Field label={t('内容语言')}><select value={form.language} onChange={event => update('language', event.target.value)}><option value="zh-CN">{t('简体中文')}</option><option value="en">{t('英语')}</option><option value="ja">{t('日语')}</option><option value="ko">{t('韩语')}</option><option value="es">{t('西班牙语')}</option></select></Field>
              <Field label={t('检索时间范围')}><select value={form.recency} onChange={event => update('recency', event.target.value as AutoPlanInput['recency'])}><option value="day">{t('近 24 小时')}</option><option value="week">{t('近 7 天')}</option><option value="month">{t('近 30 天')}</option><option value="any">{t('不限')}</option></select></Field>
              <Field label={t('最大加权长度')}><input aria-label={t('最大加权长度')} type="number" min={40} max={280} value={form.maxWeightedLength} onChange={event => update('maxWeightedLength', Number(event.target.value))}/><small>{t('按网站发布字数规则计算。')}</small></Field>
              <Field label={t('话题标签')}><input value={form.hashtagsText} onChange={event => update('hashtagsText', event.target.value)} placeholder={t('#话题一 #话题二')}/></Field>
              <Field label={t('禁词')} wide><textarea rows={2} value={form.forbiddenWordsText} onChange={event => update('forbiddenWordsText', event.target.value)} placeholder={t('每行一个，命中后拦截')}/></Field>
              <Field label={t('排除关键词')} wide><textarea rows={2} value={form.excludedKeywordsText} onChange={event => update('excludedKeywordsText', event.target.value)} placeholder={t('不希望取材或写入的关键词')}/></Field>
              <Field label={t('禁止话题')} full><textarea rows={2} value={form.forbiddenTopicsText} onChange={event => update('forbiddenTopicsText', event.target.value)} placeholder={t('描述需要避开的内容主题')}/></Field>
              <div className={styles.inline + ' ' + styles.full}><label><input type="checkbox" checked={form.allowLinks} onChange={event => update('allowLinks', event.target.checked)}/>{t('允许正文链接')}</label><span className={styles.hint}>{t('每次生成都检查来源、敏感词、口语风格和近期重复内容。')}</span></div>
            </div>
          </details>
          <div className={styles.formActions}>
            <div className={styles.inline}><label><input type="checkbox" checked={form.enabled} onChange={event => update('enabled', event.target.checked)}/>{t('保存后启用')}</label><span className={styles.hint}>{form.runMode === 'publish' ? t('启用后按计划自动发布到已授权账号。') : form.runMode === 'review' ? t('先生成候选稿，逐条确认后加入待发送。') : t('启用后按计划生成草稿，保留在执行记录中。')}</span></div>
            <button className="button button-primary" type="submit"><Save size={14}/>{save.isPending ? t('正在保存…') : t('保存计划')}</button>
          </div>
        </fieldset>
      </form>
    </section>}
    {plans.isPending ? <Loading label={t('正在读取自动发帖计划…')}/> : plans.error ? <ErrorNotice message={errorMessage(plans.error)} retry={() => void plans.refetch()}/> : <div className={styles.layout}>
      <section className={'panel ' + styles.panel} aria-labelledby="auto-plans-title">
        <div className={styles.heading}><h2 id="auto-plans-title"><CalendarClock size={15}/>{t('发帖计划')}</h2><span className={styles.count}>{t('{count} 个', { count: number(visiblePlans.length) })}</span></div>
        {visiblePlans.length ? <div className={styles.plans}>{visiblePlans.map(plan => <article key={plan.id} className={styles.plan + (selected?.id === plan.id ? ' ' + styles.selected : '')}>
          <div className={styles.planTitle}><button type="button" onClick={() => select(plan)} disabled={busy} aria-pressed={selected?.id === plan.id}>{plan.name}</button><span className={styles.badge + (plan.enabled ? ' ' + styles.enabled : '')}>{plan.enabled ? t('已启用') : t('已暂停')}</span></div>
          <p className={styles.planInfo}>{t('{count} 篇 / 天 · {schedule} · {mode}', { count: number(plan.dailyCount), schedule: t(scheduleNames[plan.scheduleMode]), mode: t(modeNames[plan.runMode]) })}{plan.useXHotPosts ? ' · ' + t('X 热帖') : ''}<br/>{plan.timezone} · {plan.keywords.join(locale === 'zh-CN' || locale === 'ja' ? '、' : ', ') || t('按提示词选题')}</p>
          <div className={styles.actions}>
            <button className="button button-secondary button-small" type="button" onClick={() => edit(plan)} disabled={busy} aria-label={t('编辑计划 {name}', { name: plan.name })}>{t('编辑')}</button>
            <button className="button button-secondary button-small" type="button" onClick={() => enable(plan)} disabled={busy || (!plan.enabled && !readyFor(plan))} aria-label={t(plan.enabled ? '暂停计划 {name}' : '启用计划 {name}', { name: plan.name })}>{plan.enabled ? <Pause size={13}/> : <Play size={13}/>} {plan.enabled ? t('暂停') : t('启用')}</button>
            <button className="text-button" type="button" disabled={busy} onClick={() => { if (window.confirm(t('归档此计划并停止后续执行？已发布帖子可在发帖工作台的发布记录中查看。'))) archive.mutate(plan.id); }} aria-label={t('归档计划 {name}', { name: plan.name })}>{t('归档')}</button>
          </div>
        </article>)}</div> : <p className={styles.empty}>{t('还没有计划。点击“新建计划”设置关键词和发布时间。')}</p>}
      </section>
      <div className={styles.column}>
        <section className={'panel ' + styles.panel} aria-labelledby="auto-queue-title">
          <div className={styles.heading}><h2 id="auto-queue-title">{selected ? selected.name : t('执行队列')}</h2><div className={styles.toolbar}>
            <input type="date" aria-label={t('查看排期日期')} value={day} disabled={busy} onChange={event => { if (event.target.value) setDay(event.target.value); }}/>
            <button className="icon-button" type="button" aria-label={t('刷新自动发帖记录')} onClick={() => void runs.refetch()} disabled={!selected || runs.isFetching}><RefreshCw size={15}/></button>
          </div></div>
          {selected && <div className={styles.heading}><span className={styles.hint}>{t('时间按 {timezone} 显示', { timezone: selected.timezone })}</span><div className={styles.actions}>
            <button className="button button-secondary button-small" type="button" disabled={busy} onClick={() => createDay.mutate()}>{t('生成当日排期')}</button>
            <button className="button button-primary button-small" type="button" disabled={busy || !readyFor(selected)} onClick={() => generateDay.mutate()}><Sparkles size={13}/>{generateDay.isPending ? t('正在生成…') : t('生成候选稿')}</button>
            <button className="button button-secondary button-small" type="button" disabled={busy || !readyFor(selected)} onClick={() => { if (window.confirm(t('试运行会调用检索和 AI 模型，并计入现有总预算；结果仅预览，不会发布。继续？'))) trial.mutate(selected.id); }}>{trial.isPending ? t('正在试运行…') : t('试运行')}</button>
          </div></div>}
          {!selected ? <p className={styles.empty}>{t('选择或新建一个发帖计划。')}</p> : runs.isPending ? <Loading label={t('正在读取排期…')}/> : runs.error ? <div className={styles.preview}><ErrorNotice message={errorMessage(runs.error)} retry={() => void runs.refetch()}/></div> : currentRuns.length ? <div className={styles.queue}>{currentRuns.map(run => <article className={styles.run} key={run.id}>
            <div className={styles.runCopy}><div className={styles.runMeta}><span className={styles.badge + ' ' + (styles[run.status] ?? '')}>{t(statusNames[run.status] ?? run.status)}</span><time dateTime={run.scheduledAt}>{timeLabel(run.scheduledAt, selected.timezone, locale)}</time></div><button className={styles.runTitle} type="button" onClick={() => reveal(run)}>{run.topic || run.content || (run.reason ? systemMessage(run.reason) : t('到准备时间后检索并生成内容'))}</button></div>
            <div className={styles.runActions}><button className="text-button" type="button" onClick={() => reveal(run)} aria-controls="automatic-post-preview" aria-label={t('预览任务 {name}', { name: run.id })}>{t('预览')}</button>{['pending', 'ready'].includes(run.status) && <>
              <button className="text-button" type="button" disabled={busy} onClick={() => { setAdjusting(run); setNewTime(browserDateTime(run.scheduledAt)); }} aria-label={t('调整任务时间 {name}', { name: run.id })}>{t('调整时间')}</button>
              <button className="text-button" type="button" disabled={busy} onClick={() => skip.mutate(run.id)} aria-label={t('跳过任务 {name}', { name: run.id })}>{t('跳过')}</button>
            </>}</div>
          </article>)}</div> : <p className={styles.empty}>{t('该日期暂无排期。生成当日排期可查看具体时间。')}</p>}
          {adjusting && <form className={styles.reschedule} onSubmit={event => { event.preventDefault(); if (Number.isFinite(new Date(newTime).getTime())) reschedule.mutate(); }}>
            <Field label={t('新时间（浏览器本地时间，时区：{timezone}）', { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })}><input type="datetime-local" aria-label={t('调整后的发布时间')} value={newTime} onChange={event => setNewTime(event.target.value)} required/></Field>
            <button className="button button-primary" type="submit" disabled={busy}>{t('保存时间')}</button><button className="button button-secondary" type="button" disabled={busy} onClick={() => setAdjusting(null)}>{t('取消调整')}</button>
          </form>}
        </section>
        <section ref={previewRegion} id="automatic-post-preview" tabIndex={-1} className={'panel ' + styles.panel + ' ' + styles.previewPanel} aria-labelledby="auto-preview-title">
          <div className={styles.heading}><h2 id="auto-preview-title">{trialPreview ? t('试运行预览') : t('内容预览')}</h2>{currentPreview && <span className={styles.badge + ' ' + (styles[currentPreview.status] ?? '')}>{t(statusNames[currentPreview.status] ?? currentPreview.status)}</span>}</div>
          {currentPreview ? <div className={styles.preview}>
            {currentPreview.topic && <strong>{currentPreview.topic}</strong>}
            {canApprove ? <form className={styles.candidateEditor} onSubmit={event => {
              event.preventDefault();
              const date = new Date(candidateTime);
              if (!candidateContent.trim()) { setNotice({ error: true, message: '请填写待发送正文。' }); return; }
              if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) { setNotice({ error: true, message: '请选择未来的发送时间。' }); return; }
              const parts = new Intl.DateTimeFormat('en-CA', { timeZone: selected?.timezone ?? 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
              const candidateDay = ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)!.value).join('-');
              if (candidateDay !== currentPreview.day) { setNotice({ error: true, message: '发送时间须在此计划的同一天；如需换日，请切换日期重新生成。' }); return; }
              approve.mutate();
            }}>
              <Field label={t('待确认正文')} full><textarea aria-label={t('待确认正文')} rows={5} value={candidateContent} maxLength={10000} onChange={event => setCandidateContent(event.target.value)} disabled={busy} required/></Field>
              <Field label={t('发送时间（浏览器时区：{timezone}）', { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })}><input aria-label={t('确认发送时间')} type="datetime-local" min={browserDateTime(new Date().toISOString())} value={candidateTime} onChange={event => setCandidateTime(event.target.value)} disabled={busy} required/><small>{t('可调整到 {day} 的未来时间，计划时区 {timezone}。', { day: currentPreview.day, timezone: selected?.timezone ?? 'Asia/Shanghai' })}</small></Field>
              <div className={styles.actions}><button className="button button-primary button-small" type="submit" disabled={busy || !candidateContent.trim()}>{approve.isPending ? t('正在加入…') : t('确认加入待发送')}</button><span className={styles.hint}>{candidateContent !== currentPreview.content ? t('已修改正文，确认时使用当前版本。') : t('确认后按所选时间发送。')}</span></div>
            </form> : <p className={styles.previewText}>{currentPreview.content || t('此任务尚未生成可发布正文。')}</p>}
            {currentPreview.status === 'queued' && <div className={styles.actions}><button className="button button-secondary button-small" type="button" disabled>{t('已加入待发送')}</button><Link className="text-button" href="/compose?tab=scheduled">{t('前往待发送')}<ExternalLink size={12}/></Link></div>}
            {trialPreview && <p className={styles.hint}>{t('试运行仅查看生成效果。请使用“生成候选稿”保存可确认的候选内容。')}</p>}
            {currentPreview.publishedTweetId && currentPreview.mode === 'live' && <a className="text-button" target="_blank" rel="noopener noreferrer" href={'https://x.com/i/status/' + encodeURIComponent(currentPreview.publishedTweetId)}><ExternalLink size={13}/>{t('查看原帖')}</a>}
            {currentPreview.checks.length > 0 && <><h3 className={styles.previewHeading}>{t('生成时检查结果')}</h3><ul className={styles.checks}>{currentPreview.checks.map((check, index) => <li key={index}>{t(check)}</li>)}</ul></>}
            {currentPreview.reason && <p className={styles.reason}>{systemMessage(currentPreview.reason)}</p>}
            {currentPreview.sources.length > 0 && <><h3 className={styles.previewHeading}>{t('取材来源')}</h3>{currentPreview.sources.some(source => source.xPost) && <p className={styles.hint}>{t('来源图片与视频供查看，发布时不会自动上传原帖媒体。')}</p>}<div className={styles.sourceList}>{currentPreview.sources.map(source => source.xPost ? <div key={source.id}><SourcePostPreview post={source.xPost}/>{currentPreview.sourceIds.includes(source.id) && <span className={styles.hint}>{t('生成时引用此来源')}</span>}</div> : <div className={styles.source} key={source.id}>{safeHttpUrl(source.url) ? <a href={safeHttpUrl(source.url)!} target="_blank" rel="noopener noreferrer"><ExternalLink size={12}/>{source.title || source.url}</a> : <span>{source.title}</span>}<p>{source.publishedAt ? timeLabel(source.publishedAt, selected?.timezone ?? 'Asia/Shanghai', locale) : t('发布时间未标注')}{currentPreview.sourceIds.includes(source.id) ? ' · ' + t('正文已引用') : ''}</p><details><summary className={styles.muted}>{t('查看资料内容')}</summary><p>{source.content}</p></details></div>)}</div></>}
          </div> : <p className={styles.empty}>{t('选择一条任务，或试运行查看文案与来源。')}</p>}
        </section>
      </div>
    </div>}
  </>;
}
