'use client';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import twitterText from 'twitter-text';
import { PenLine, Send, Save, Trash2, FileText, Clock3, Check, Link as LinkIcon, CalendarClock, Info, ExternalLink, LoaderCircle, Sparkles, RefreshCw, ImagePlus } from 'lucide-react';
import { api, post, errorMessage, errorCodeMessage } from '../../../lib/api';
import { appPath } from '../../../lib/paths';
import type { Draft, PublishTask, Settings, Session, MediaAsset, ScheduledPost } from '../../../lib/types';
import { useI18n } from '../../../i18n';
import { fingerprint, getAttempt, markAttempt, readAttempt, type Attempt } from '../../../lib/compose-attempt';
import { resolvePreviewTask, type PreviewSelection } from '../../../lib/compose-preview';
import { Empty, ErrorNotice, Loading, PageHeading } from '../../../components/ui';
import { MediaPicker } from '../../../components/media-picker';
import { SourcePostPreview } from '../../../components/source-post-preview';
import previewStyles from '../../../components/compose-preview.module.css';
const statusLabels: Record<string, string> = { published: '已发布', publishing: '处理中', running: '正在发送', completed: '已完成', failed: '未完成', uncertain: '结果待核对', partial: '主帖已发 · 回复待核对', scheduled: '待发送', blocked: '等待恢复', cancelled: '已取消' };
function localDateTime(date: Date) { const n = (v: number) => String(v).padStart(2, '0'); return `${date.getFullYear()}-${n(date.getMonth() + 1)}-${n(date.getDate())}T${n(date.getHours())}:${n(date.getMinutes())}`; }
type ComposerNotice = string | { publishError: string };
function Composer() {
    const { t, number, dateTime, usd } = useI18n('content');
    const client = useQueryClient(), params = useSearchParams();
    const [content, setContent] = useState(''), [allowUrl, setAllowUrl] = useState(false), [split, setSplit] = useState(false), [loadedNamespace, setLoadedNamespace] = useState<string | null>(null), [notice, setNotice] = useState<ComposerNotice>(''), [draftId, setDraftId] = useState<string | null>(null), [tab, setTab] = useState<'drafts' | 'history' | 'scheduled'>('history'), [attemptStatus, setAttemptStatus] = useState<string | undefined>(), [reference, setReference] = useState<{
        text: string;
        authorHandle: string;
        url: string;
    } | null>(null);
    const [assets, setAssets] = useState<MediaAsset[]>([]), [missingMedia, setMissingMedia] = useState<string[]>([]), [mediaBusy, setMediaBusy] = useState(false), [strategy, setStrategy] = useState<'now' | 'schedule'>('now'), [scheduledAt, setScheduledAt] = useState('');
    const [previewSelection, setPreviewSelection] = useState<PreviewSelection>({ kind: 'auto' });
    const [scheduledPreviewId, setScheduledPreviewId] = useState<string | null>(null);
    const inspirationRequested = params.get('inspiration') === '1';
    useEffect(() => { if (params.get('tab') === 'scheduled') setTab('scheduled'); }, [params]);
    const [previewVisit, setPreviewVisit] = useState(0);
    const previewPanelRef = useRef<HTMLElement>(null);
    useEffect(() => {
        if (!previewVisit) return;
        const panel = previewPanelRef.current;
        if (!panel) return;
        panel.focus({ preventScroll: true });
        panel.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }, [previewVisit]);
    function showTaskPreview(id: string) {
        setScheduledPreviewId(null);
        setPreviewSelection({ kind: 'task', id });
        // Every click reveals the panel, including an already selected record.
        setPreviewVisit(previous => previous + 1);
    }
    function showScheduledPreview(id: string) { setScheduledPreviewId(id); setPreviewSelection({ kind: 'editor' }); setPreviewVisit(previous => previous + 1); }
    function returnToEditor() { setScheduledPreviewId(null); setPreviewSelection({ kind: 'editor' }); }
    const busy = useRef(false), mediaBusyRef = useRef(false), latestFingerprint = useRef('');
    const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<Settings>('/settings') });
    const session = useQuery({ queryKey: ['session'], queryFn: () => api<Session>('/auth/session') });
    const drafts = useQuery({ queryKey: ['drafts'], queryFn: () => api<{
            drafts: Draft[];
        }>('/drafts') });
    const tasks = useQuery({ queryKey: ['tasks'], queryFn: () => api<{
            tasks: PublishTask[];
        }>('/posts/tasks'), refetchInterval: 15000 });
    const scheduled = useQuery({ queryKey: ['scheduled'], queryFn: () => api<{
            scheduled: ScheduledPost[];
        }>('/posts/scheduled'), refetchInterval: 15000 });
    const namespace = session.data?.authenticated && session.data.user && settings.data?.mode === session.data.mode ? `${settings.data.mode}:${session.data.user.username}` : null;
    const loaded = Boolean(namespace && loadedNamespace === namespace);
    async function restoreAssets(ids: string[]) { const results = await Promise.allSettled(ids.map(id => api<{
        media: MediaAsset;
    }>(`/media/${id}`))); return { assets: results.flatMap(result => result.status === 'fulfilled' ? [result.value.media] : []), missing: results.flatMap((result, index) => result.status === 'rejected' ? [ids[index]!] : []) }; }
    useEffect(() => {
        if (!namespace)
            return;
        let active = true;
        setContent('');
        setAllowUrl(false);
        setSplit(false);
        setDraftId(null);
        setReference(null);
        setAssets([]);
        setMissingMedia([]);
        setPreviewSelection({ kind: 'auto' });
        setScheduledPreviewId(null);
        setPreviewVisit(0);
        setLoadedNamespace(null);
        async function restore() {
            try {
                const saved = JSON.parse(localStorage.getItem(`xpulse-editor:${namespace}`) ?? 'null') as {
                    content?: string;
                    allowUrl?: boolean;
                    split?: boolean;
                    draftId?: string;
                    mediaIds?: string[];
                    strategy?: 'now' | 'schedule';
                    scheduledAt?: string;
                } | null;
                const restored = await restoreAssets(Array.isArray(saved?.mediaIds) ? saved.mediaIds.slice(0, 4) : []);
                if (!active)
                    return;
                setContent(saved?.content ?? '');
                setAllowUrl(saved?.allowUrl ?? false);
                setSplit(saved?.split ?? false);
                setDraftId(saved?.draftId ?? null);
                setAssets(restored.assets);
                setMissingMedia(restored.missing);
                setStrategy(saved?.strategy === 'schedule' ? 'schedule' : 'now');
                setScheduledAt(saved?.scheduledAt ?? localDateTime(new Date(Date.now() + 3600000)));
                const attempt = readAttempt(namespace!);
                setAttemptStatus(attempt?.status);
                if (inspirationRequested) {
                    const key = `xpulse-inspiration:${namespace}`;
                    const raw = sessionStorage.getItem(key);
                    if (raw)
                        setReference(JSON.parse(raw));
                    sessionStorage.removeItem(key);
                }
            }
            catch {
                if (active)
                    setScheduledAt(localDateTime(new Date(Date.now() + 3600000)));
            }
            if (active)
                setLoadedNamespace(namespace);
        }
        void restore();
        return () => { active = false; };
    }, [inspirationRequested, namespace]);
    useEffect(() => { if (!loaded || !namespace)
        return; try {
        localStorage.setItem(`xpulse-editor:${namespace}`, JSON.stringify({ content, allowUrl, split, draftId, mediaIds: [...assets.map(asset => asset.id), ...missingMedia], strategy, scheduledAt }));
    }
    catch {
        setNotice('浏览器未允许本地暂存，请使用“保存草稿”保留正文。');
    } }, [content, allowUrl, split, draftId, assets, missingMedia, strategy, scheduledAt, loaded, namespace]);
    const prepared = useMemo(() => { const urls = twitterText.extractUrlsWithIndices(content); let main = content.trim(), reply = ''; if (split && urls.length) {
        main = content;
        for (const url of [...urls].reverse())
            main = main.slice(0, url.indices[0]) + main.slice(url.indices[1]);
        main = main.trim();
        reply = [...new Set(urls.map(url => url.url))].join('\n');
    } return { main, reply, hasUrl: urls.length > 0, mainCount: twitterText.parseTweet(main).weightedLength, replyCount: twitterText.parseTweet(reply).weightedLength }; }, [content, split]);
    const scheduledPreview = scheduled.data?.scheduled.find(item => item.id === scheduledPreviewId);
    const previewTask = scheduledPreview ? null : resolvePreviewTask(tasks.data?.tasks ?? [], previewSelection, Boolean(content.trim() || assets.length || missingMedia.length));
    const previewRecord = scheduledPreview ?? previewTask;
    const historyMedia = useQuery({
        queryKey: ['task-preview-media', namespace, previewRecord?.id, ...(previewRecord?.mediaIds ?? [])],
        queryFn: () => restoreAssets(previewRecord?.mediaIds ?? []),
        enabled: Boolean(namespace && previewRecord?.mediaIds?.length),
    });
    const previewAssets = previewRecord ? historyMedia.data?.assets ?? [] : assets;
    const previewMain = scheduledPreview ? scheduledPreview.content : previewTask ? previewTask.content : prepared.main;
    const previewReply = scheduledPreview ? null : previewTask ? previewTask.replyContent : prepared.reply;
    function editContent(value: string) { setContent(value); returnToEditor(); }
    const scheduleTime = scheduledAt ? new Date(scheduledAt).getTime() : NaN;
    const scheduledIso = strategy === 'schedule' && Number.isFinite(scheduleTime) ? new Date(scheduleTime).toISOString() : undefined;
    const currentFingerprint = fingerprint(content, allowUrl, split, settings.data?.mode ?? 'mock', assets, scheduledIso);
    latestFingerprint.current = currentFingerprint;
    useEffect(() => { if (!namespace)
        return; const previous = readAttempt(namespace); setAttemptStatus(previous?.fingerprint === currentFingerprint ? previous.status : undefined); }, [currentFingerprint, namespace]);
    const pricing = settings.data?.pricing;
    const uploadPrice = pricing?.mediaUploadCostMicros ?? (settings.data?.mode === 'mock' ? 0 : undefined), metadataPrice = pricing?.mediaMetadataCostMicros ?? (settings.data?.mode === 'mock' ? 0 : undefined);
    const totalMicros = pricing && (!assets.length || (uploadPrice !== undefined && metadataPrice !== undefined)) ? (prepared.hasUrl ? (split ? pricing.textCostMicros + pricing.urlCostMicros : pricing.urlCostMicros) : pricing.textCostMicros) + assets.length * (uploadPrice ?? 0) + assets.filter(asset => asset.alt).length * (metadataPrice ?? 0) : null;
    const validText = prepared.main.trim() ? twitterText.parseTweet(prepared.main).valid : assets.length > 0;
    const valid = Boolean(validText && (!prepared.reply || twitterText.parseTweet(prepared.reply).valid) && (!prepared.hasUrl || allowUrl || split) && !missingMedia.length);
    const locked = ['uncertain', 'partial', 'publishing', 'published', 'scheduled', 'running', 'completed', 'blocked'].includes(attemptStatus ?? '');
    const publish = useMutation({ mutationFn: async () => {
            if (busy.current || mediaBusyRef.current)
                throw new Error('图片或发布请求正在处理中。');
            if (!namespace)
                throw new Error('请等待会话确认后再发布。');
            if (strategy === 'schedule' && (!scheduledIso || scheduleTime <= Date.now() + 1000))
                throw new Error('请选择未来的发送时间。');
            busy.current = true;
            let attempt: Attempt;
            try {
                attempt = getAttempt(currentFingerprint, namespace);
            }
            catch {
                busy.current = false;
                throw new Error('无法保存发布请求标识，请允许浏览器本地存储后再发布。');
            }
            try {
                const body = { content, idempotencyKey: attempt.key, allowUrl, splitUrlToReply: split, mediaIds: assets.map(asset => asset.id), mediaVersions: assets.map(asset => asset.version) };
                if (strategy === 'schedule') {
                    const result = await post<{
                        scheduled: ScheduledPost;
                        mode: string;
                        queued: boolean;
                    }>('/posts/schedule', { ...body, scheduledAt: scheduledIso });
                    markAttempt(attempt, result.scheduled.status, namespace);
                    if (latestFingerprint.current === attempt.fingerprint)
                        setAttemptStatus(result.scheduled.status);
                    return { kind: 'scheduled' as const, ...result };
                }
                const result = await post<{
                    task: PublishTask;
                    mode: string;
                }>('/posts/publish', body);
                markAttempt(attempt, result.task.status, namespace);
                if (latestFingerprint.current === attempt.fingerprint)
                    setAttemptStatus(result.task.status);
                return { kind: 'published' as const, ...result };
            }
            finally {
                busy.current = false;
            }
        }, onSuccess: result => { void client.invalidateQueries({ queryKey: ['tasks'] }); void client.invalidateQueries({ queryKey: ['scheduled'] }); void client.invalidateQueries({ queryKey: ['billing'] }); if (result.kind === 'scheduled') {
            setTab('scheduled');
            setNotice(result.queued ? '排期已保存，工作队列将在指定时间执行。' : '排期已保存，等待调度服务接管。');
        }
        else {
            setTab('history');
            setScheduledPreviewId(null);
            setPreviewSelection({ kind: 'task', id: result.task.id });
            client.setQueryData<{ tasks: PublishTask[] }>(['tasks'], previous => ({ tasks: [result.task, ...(previous?.tasks ?? []).filter(task => task.id !== result.task.id)] }));
            setNotice(result.task.status === 'published' ? (result.mode === 'mock' ? '请求已完成（未发送到 X）。' : '发布完成，已写入发布记录。') : errorCodeMessage(result.task.errorMessage) ?? '发布结果需要核对。请查看记录，主帖不会自动重发。');
        } }, onError: error => setNotice({ publishError: errorMessage(error) }) });
    const save = useMutation({ mutationFn: () => { const body = { content, allowUrl, splitUrlToReply: split, mediaIds: assets.map(asset => asset.id) }; return draftId ? api<{
            draft: Draft;
        }>(`/drafts/${draftId}`, { method: 'PUT', body: JSON.stringify(body) }) : post<{
            draft: Draft;
        }>('/drafts', body); }, onSuccess: result => { setDraftId(result.draft.id); void client.invalidateQueries({ queryKey: ['drafts'] }); setNotice('草稿已保存。'); setTab('drafts'); }, onError: error => setNotice(errorMessage(error)) });
    const remove = useMutation({ mutationFn: (id: string) => api(`/drafts/${id}`, { method: 'DELETE' }), onSuccess: (_, id) => { if (id === draftId)
            setDraftId(null); void client.invalidateQueries({ queryKey: ['drafts'] }); setNotice('草稿已删除。'); }, onError: error => setNotice(errorMessage(error)) });
    const cancel = useMutation({ mutationFn: (id: string) => api(`/posts/scheduled/${id}`, { method: 'DELETE' }), onSuccess: () => { void client.invalidateQueries({ queryKey: ['scheduled'] }); setNotice('排期已取消。'); }, onError: error => setNotice(errorMessage(error)) });
    async function load(draft: Draft) { if ((content.trim() || assets.length) && JSON.stringify({ content, allowUrl, split, ids: assets.map(a => a.id) }) !== JSON.stringify({ content: draft.content, allowUrl: draft.allowUrl, split: draft.splitUrlToReply, ids: draft.mediaIds ?? [] }) && !window.confirm(t('载入此草稿将替换当前编辑内容，是否继续？')))
        return; mediaBusyRef.current = true; setMediaBusy(true); try {
        const restored = await restoreAssets(draft.mediaIds ?? []);
        setContent(draft.content);
        setAllowUrl(draft.allowUrl);
        setSplit(draft.splitUrlToReply);
        setDraftId(draft.id);
        setAssets(restored.assets);
        setMissingMedia(restored.missing);
        returnToEditor();
        setNotice('已载入草稿。');
    }
    finally {
        mediaBusyRef.current = false;
        setMediaBusy(false);
    } }
    function submit() { if (!valid || publish.isPending || !settings.data || mediaBusyRef.current || totalMicros === null)
        return; if (strategy === 'schedule' && (!scheduledIso || scheduleTime <= Date.now() + 1000)) {
        setNotice('请选择未来的发送时间。');
        return;
    } const question = t(strategy === 'schedule' ? '确认保存此发布排期？' : settings.data.mode === 'mock' ? '确认提交此发布请求？本次不会发送到 X。' : '确认立即发布到 X？');
    const estimate = t(split && prepared.hasUrl ? '预计合计费用 {cost}（主帖与回复合计）' : '预计合计费用 {cost}', { cost: usd(totalMicros / 1e6) });
    if (window.confirm(question + '\n' + estimate))
        publish.mutate(); }
    if (settings.error)
        return <ErrorNotice message={errorMessage(settings.error)} retry={() => void settings.refetch()}/>;
    if (!loaded)
        return <Loading label={t('正在恢复你的创作空间…')}/>;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return <><PageHeading title={t('发帖工作台')}/>{notice && <div className={`notice ${publish.error ? 'notice-error' : 'notice-info'}`} role="status"><Info size={17}/><span>{typeof notice === 'string' ? t(notice) : t('{message} 保留了本次请求标识，再次提交会核对同一请求。', { message: t(notice.publishError) })}</span></div>}
 <div className="compose-grid"><section className="panel editor-panel"><div className="panel-heading"><h2><PenLine size={18}/>{draftId ? t('编辑草稿') : t('新建帖子')}</h2></div>
 {reference && <div className="inspiration-note"><div><Sparkles size={17}/><strong>{t('创作参考')}</strong><button className="text-button" onClick={() => setReference(null)}>{t('收起')}</button></div><p>{reference.text}</p><span>@{reference.authorHandle}</span><button className="text-button" onClick={() => { editContent(content ? `${content}\n\n${reference.text}` : reference.text); setReference(null); }}>{t('将参考正文带入编辑器')}</button></div>}
 <div className="editor-body"><label className="editor-label" htmlFor="post-content">{t('帖子正文')}</label><textarea id="post-content" value={content} onChange={event => editContent(event.target.value)} maxLength={10000} placeholder={t('今天，有什么值得分享？')} rows={6} disabled={publish.isPending}/><div className="editor-bottom"><div className="quick-tags">{['#AI', '#BuildInPublic', '#开发记录'].map(tag => <button key={tag} className="tag-button" onClick={() => editContent(content + (content ? ' ' : '') + tag)} disabled={publish.isPending}>{tag}</button>)}</div><span className={`character-counter ${prepared.mainCount > 280 ? 'over-limit' : ''}`}><span className="character-ring" style={{ background: `conic-gradient(${prepared.mainCount > 280 ? '#d54b52' : '#6366f1'} ${Math.min(100, prepared.mainCount / 280 * 100)}%, #e8eaf0 0)` }}/>{number(prepared.mainCount)} / {number(280)}</span></div></div>
 <MediaPicker assets={assets} onChange={value => { setAssets(value); returnToEditor(); }} disabled={publish.isPending || save.isPending} onBusyChange={value => { mediaBusyRef.current = value; setMediaBusy(value); }}/>
 {missingMedia.length > 0 && <div className="notice notice-error missing-media" role="alert"><span>{t('{count} 张图片无法恢复。请重新选择图片，或明确移除失效附件后再提交。', { count: number(missingMedia.length) })}</span><button className="text-button" onClick={() => setMissingMedia([])}>{t('移除失效附件')}</button></div>}
 <div className={`cost-panel ${prepared.hasUrl ? 'with-url' : ''}`}><div className="cost-panel-title"><span><LinkIcon size={17}/>{prepared.hasUrl ? t('正文包含链接') : t('发布费用预估')}</span><strong>{totalMicros === null ? t('费用待配置') : usd(totalMicros / 1e6)}</strong></div><p>{settings.data?.mode === 'mock' ? t('当前环境不会向 X 发送请求。') : t('按文本、图片上传、替代文本及回复的配置费率合计估算。')}</p>{prepared.hasUrl && <div className="url-options"><label><input type="radio" name="url-strategy" checked={!split && allowUrl} onChange={() => { setSplit(false); setAllowUrl(true); }} disabled={publish.isPending}/>{t('保留正文链接')}</label><label><input type="radio" name="url-strategy" checked={split} onChange={() => { setSplit(true); setAllowUrl(false); }} disabled={publish.isPending}/>{t('链接放入首条回复')}</label>{split && <span>{t('主帖与回复分别计费 · 回复 {count} / {limit} 字符', { count: number(prepared.replyCount), limit: number(280) })}</span>}</div>}</div>
 <div className="publish-strategy"><label><input type="radio" name="publish-strategy" checked={strategy === 'now'} onChange={() => setStrategy('now')} disabled={publish.isPending}/><Send size={16}/>{t('立即发布')}</label><label><input type="radio" name="publish-strategy" checked={strategy === 'schedule'} onChange={() => setStrategy('schedule')} disabled={publish.isPending}/><CalendarClock size={16}/>{t('定时发布')}</label>{strategy === 'schedule' && <div className="schedule-time"><label htmlFor="scheduled-at">{t('发送日期与时间')}</label><input id="scheduled-at" type="datetime-local" value={scheduledAt} min={localDateTime(new Date())} onChange={event => setScheduledAt(event.target.value)} disabled={publish.isPending}/><span>{t('当前时区：{timezone}', { timezone })}</span></div>}</div>
 <div className="publish-actions"><button className="button button-secondary" disabled={save.isPending || publish.isPending || mediaBusy || Boolean(missingMedia.length)} onClick={() => save.mutate()}>{save.isPending ? <LoaderCircle size={17} className="spin"/> : <Save size={17}/>}{t('保存草稿')}</button><button className="button button-primary" disabled={!valid || publish.isPending || !settings.data || locked || mediaBusy || totalMicros === null} onClick={submit}>{publish.isPending ? <LoaderCircle size={17} className="spin"/> : locked ? <Check size={17}/> : strategy === 'schedule' ? <CalendarClock size={17}/> : <Send size={17}/>} {publish.isPending ? t('正在提交…') : locked ? t('已提交 · 查看记录') : strategy === 'schedule' ? t('保存排期') : t('立即发布')}</button></div>{locked && <p className="submission-note">{t('这段内容已有发布请求，请在右侧核对记录。修改内容、图片或时间会开始新的请求。')}</p>}
 </section><div className="compose-right">
 <section ref={previewPanelRef} id="post-preview-panel" tabIndex={-1} className={`panel preview-panel ${previewStyles.panel}`} aria-label={t('帖子预览')} data-testid="post-preview">
   {previewRecord && previewVisit > 0 && <span key={previewVisit} className={previewStyles.attention} aria-hidden="true"/>}
   <div className={`panel-heading ${previewStyles.heading}`}><h2><FileText size={18}/>{scheduledPreview ? t('排期预览') : previewTask ? t('记录预览') : t('实时预览')}</h2>{previewRecord && <button type="button" className="button button-secondary button-small" onClick={returnToEditor}>{t('返回实时预览')}</button>}</div>
   {previewTask && <div className={previewStyles.recordMeta}><span className={`status-badge status-${previewTask.status}`}>{previewTask.mode === 'mock' && previewTask.status === 'published' ? t('未发送到 X') : t(statusLabels[previewTask.status] ?? previewTask.status)}</span><span>{dateTime(previewTask.createdAt)}</span>{previewTask.publishedTweetId && previewTask.mode === 'live' && <a target="_blank" rel="noopener noreferrer" href={`https://x.com/i/status/${encodeURIComponent(previewTask.publishedTweetId)}`}><ExternalLink size={13}/>{t('查看原帖')}</a>}</div>}
   {scheduledPreview && <div className={previewStyles.recordMeta}><span className={`status-badge status-${scheduledPreview.status}`}>{t(statusLabels[scheduledPreview.status] ?? scheduledPreview.status)}</span><span>{t('发送时间 {time} · {timezone}', { time: dateTime(scheduledPreview.scheduledAt), timezone })}</span></div>}
   <div className="tweet-preview">
     <div className="preview-author"><span className="preview-avatar">X</span><div><strong>{t('X 账号')}</strong><span>{scheduledPreview ? t('待发送队列中的内容') : previewTask ? t('发布记录中的内容') : t('编辑中的帖子')}</span></div></div>
     <p className={previewMain ? '' : 'placeholder'}>{previewMain || (previewRecord ? t('图片帖子') : assets.length ? '' : t('帖子预览'))}</p>
     {previewRecord?.mediaIds?.length && historyMedia.isPending ? <p className={previewStyles.mediaNote}>{t('正在读取已保存的图片…')}</p> : null}
     {previewAssets.length > 0 && <div className={`preview-media-grid media-count-${previewAssets.length}`}>{previewAssets.map((asset, index) => <PreviewImage key={asset.id} asset={asset} index={index}/>)}</div>}
     {previewRecord && (historyMedia.data?.missing.length || historyMedia.error) ? <p className={previewStyles.mediaNote}>{t('部分图片无法在本地预览，可通过原帖链接查看。')}</p> : null}
     {previewReply && <div className="reply-preview"><span className="preview-avatar small">X</span><div><strong>{t('首条回复')}</strong><p>{previewReply}</p></div></div>}
   </div>
   {Boolean(scheduledPreview?.sourcePosts?.length) && <div className={previewStyles.sourcePosts}><h3>{t('引用来源')}</h3><p>{t('来源图片与视频供查看，发布时不会自动上传原帖媒体。')}</p>{scheduledPreview!.sourcePosts!.map(source => <SourcePostPreview key={source.id} post={source}/>)}</div>}
 </section>
 <section className="panel queue-panel"><div className="panel-heading"><div className="tabs"><button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}><Clock3 size={16}/>{t('发布记录')}</button><button className={tab === 'scheduled' ? 'active' : ''} onClick={() => setTab('scheduled')}><CalendarClock size={16}/>{t('待发送')}</button><button className={tab === 'drafts' ? 'active' : ''} onClick={() => setTab('drafts')}><FileText size={16}/>{t('草稿箱')}{drafts.data?.drafts.length ? <span className="count-badge">{number(drafts.data.drafts.length)}</span> : null}</button></div><button className="icon-button" aria-label={t('刷新记录')} onClick={() => { void tasks.refetch(); void drafts.refetch(); void scheduled.refetch(); }}><RefreshCw size={16}/></button></div>
 {tab === 'history' ? (tasks.isPending ? <Loading /> : tasks.error ? <div className="panel-notice"><ErrorNotice message={errorMessage(tasks.error)}/></div> : tasks.data?.tasks.length ? <div className="queue-items">{tasks.data.tasks.map(task => <div className={`queue-item ${previewTask?.id === task.id ? previewStyles.selectedRecord : ''}`} key={task.id}><div className="queue-item-meta"><span className={`status-badge status-${task.status}`}>{task.mode === 'mock' && task.status === 'published' ? t('未发送到 X') : t(statusLabels[task.status] ?? task.status)}</span><span>{dateTime(task.createdAt)}</span></div><p>{task.content || t('图片帖子')}</p><MediaSummary ids={task.mediaIds ?? []}/><div className={previewStyles.recordActions}><button type="button" className="button button-secondary button-small" aria-controls="post-preview-panel" aria-pressed={previewTask?.id === task.id} onClick={() => showTaskPreview(task.id)}>{t('查看预览')}</button>{previewTask?.id === task.id && <span className={previewStyles.selectionLabel}>{t('当前预览')}</span>}</div><div className="queue-item-footer"><span>{t('预计合计 {cost}', { cost: usd(task.estimatedCostMicros / 1e6) })}</span>{task.publishedTweetId && task.mode === 'live' && <a target="_blank" rel="noopener noreferrer" href={`https://x.com/i/status/${encodeURIComponent(task.publishedTweetId)}`}><ExternalLink size={14}/>{t('查看原帖')}</a>}</div>{errorCodeMessage(task.errorMessage) && <div className="task-warning">{t(errorCodeMessage(task.errorMessage) ?? '')}</div>}{['uncertain', 'partial'].includes(task.status) && <div className="task-warning">{t('请核对 X 账号记录；当前请求不会自动重发主帖。')}</div>}</div>)}</div> : <Empty title={t('还没有发布记录')} description={t('提交第一条帖子后，可以在这里核对状态。')}/>) : tab === 'scheduled' ? (scheduled.isPending ? <Loading /> : scheduled.error ? <div className="panel-notice"><ErrorNotice message={errorMessage(scheduled.error)} retry={() => void scheduled.refetch()}/></div> : scheduled.data?.scheduled.length ? <div className="queue-items">{scheduled.data.scheduled.map(item => <div className={`queue-item ${scheduledPreview?.id === item.id ? previewStyles.selectedRecord : ''}`} key={item.id}><div className="queue-item-meta"><span className={`status-badge status-${item.status}`}>{t(statusLabels[item.status] ?? item.status)}</span><span>{dateTime(item.scheduledAt)}</span></div><p>{item.content || t('图片帖子')}</p><MediaSummary ids={item.mediaIds}/>{Boolean(item.sourcePosts?.length) && <span className="queue-media-summary">{t('{count} 条引用来源', { count: number(item.sourcePosts!.length) })}</span>}<div className={previewStyles.recordActions}><button type="button" className="button button-secondary button-small" aria-controls="post-preview-panel" aria-pressed={scheduledPreview?.id === item.id} aria-label={t('预览排期 {id}', { id: item.id })} onClick={() => showScheduledPreview(item.id)}>{t('查看预览')}</button>{scheduledPreview?.id === item.id && <span className={previewStyles.selectionLabel}>{t('当前预览')}</span>}</div><div className="queue-item-footer"><span>{t('发送时间 · {timezone}', { timezone })}</span>{['scheduled', 'blocked'].includes(item.status) && <button className="text-button" onClick={() => { if (window.confirm(t('取消此发布排期？')))
        cancel.mutate(item.id); }} disabled={cancel.isPending}>{t('取消排期')}</button>}</div>{item.error && <div className="task-warning">{t(errorCodeMessage(item.error) ?? '') || (item.status === 'uncertain' ? t('发布结果未确认，请核对账号记录。') : item.status === 'blocked' ? t('预算或服务配置暂不可用，恢复后继续处理。') : t('此任务未完成，请核对运行记录。'))}</div>}</div>)}</div> : <Empty title={t('暂无排期')} description={t('选择定时发布，内容将在指定时间进入发送流程。')}/>) : (drafts.isPending ? <Loading /> : drafts.error ? <div className="panel-notice"><ErrorNotice message={errorMessage(drafts.error)}/></div> : drafts.data?.drafts.length ? <div className="queue-items">{drafts.data.drafts.map(draft => <div className="queue-item" key={draft.id}><div className="queue-item-meta"><span className="status-badge status-draft">{t('草稿')}</span><span>{dateTime(draft.updatedAt)}</span></div><button className="draft-content" onClick={() => void load(draft)}>{draft.content || (draft.mediaIds?.length ? t('图片草稿') : t('空白草稿'))}</button><MediaSummary ids={draft.mediaIds ?? []}/><div className="queue-item-footer"><button className="text-button" onClick={() => void load(draft)}>{t('继续编辑')}</button><button className="icon-button" aria-label={t('删除草稿')} onClick={() => { if (window.confirm(t('删除此草稿？')))
        remove.mutate(draft.id); }} disabled={remove.isPending}><Trash2 size={15}/></button></div></div>)}</div> : <Empty title={t('暂无草稿')} description={t('未完成的内容，可以保存为草稿。')}/>)}</section>
 </div></div></>;
}
function PreviewImage({ asset, index }: { asset: MediaAsset; index: number }) {
    const { t, number } = useI18n('content');
    const [unavailable, setUnavailable] = useState(false);
    useEffect(() => setUnavailable(false), [asset.id, asset.version]);
    return unavailable ? <p className={previewStyles.mediaNote}>{t('图片 {count} 暂不可用。', { count: number(index + 1) })}</p> : <img src={appPath(`/api/backend/v1/media/${asset.id}/content`)} alt={asset.alt || t('帖子图片 {count}', { count: number(index + 1) })} onError={() => setUnavailable(true)}/>;
}
function MediaSummary({ ids }: {
    ids: string[];
}) { const { t, number } = useI18n('content'); return ids.length ? <span className="queue-media-summary"><ImagePlus size={14}/>{t('{count} 张图片', { count: number(ids.length) })}</span> : null; }
export default function ComposePage() { return <Suspense fallback={<Loading />}><Composer /></Suspense>; }
