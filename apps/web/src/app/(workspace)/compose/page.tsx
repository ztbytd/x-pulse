'use client';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import twitterText from 'twitter-text';
import { PenLine, Send, Save, Trash2, FileText, Clock3, Check, Link as LinkIcon, CalendarClock, Info, ExternalLink, LoaderCircle, Sparkles, RefreshCw, ImagePlus, Heart, Repeat2, MessageCircle, Eye } from 'lucide-react';
import { api, post, errorMessage } from '../../../lib/api';
import { appPath } from '../../../lib/paths';
import type { Draft, PublishTask, Settings, Session, MediaAsset, ScheduledPost } from '../../../lib/types';
import { dateTime, usd } from '../../../lib/format';
import { fingerprint, getAttempt, markAttempt, readAttempt, type Attempt } from '../../../lib/compose-attempt';
import { Empty, ErrorNotice, Loading, PageHeading } from '../../../components/ui';
import { MediaPicker } from '../../../components/media-picker';
const statusLabels: Record<string, string> = { published: '已发布', publishing: '处理中', running: '正在发送', completed: '已完成', failed: '未完成', uncertain: '结果待核对', partial: '主帖已发 · 回复待核对', scheduled: '待发送', blocked: '等待恢复', cancelled: '已取消' };
function localDateTime(date: Date) { const n = (v: number) => String(v).padStart(2, '0'); return `${date.getFullYear()}-${n(date.getMonth() + 1)}-${n(date.getDate())}T${n(date.getHours())}:${n(date.getMinutes())}`; }
function Composer() {
    const client = useQueryClient(), params = useSearchParams();
    const [content, setContent] = useState(''), [allowUrl, setAllowUrl] = useState(false), [split, setSplit] = useState(false), [loadedNamespace, setLoadedNamespace] = useState<string | null>(null), [notice, setNotice] = useState(''), [draftId, setDraftId] = useState<string | null>(null), [tab, setTab] = useState<'drafts' | 'history' | 'scheduled'>('history'), [attemptStatus, setAttemptStatus] = useState<string | undefined>(), [reference, setReference] = useState<{
        text: string;
        authorHandle: string;
        url: string;
    } | null>(null);
    const [assets, setAssets] = useState<MediaAsset[]>([]), [missingMedia, setMissingMedia] = useState<string[]>([]), [mediaBusy, setMediaBusy] = useState(false), [strategy, setStrategy] = useState<'now' | 'schedule'>('now'), [scheduledAt, setScheduledAt] = useState('');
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
                if (params.get('inspiration') === '1') {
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
    }, [params, namespace]);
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
            setNotice(result.task.status === 'published' ? (result.mode === 'mock' ? '演示发布完成，已写入发布记录。' : '发布完成，已写入发布记录。') : '发布结果需要核对。请查看记录，主帖不会自动重发。');
        } }, onError: error => setNotice(`${errorMessage(error)} 保留了本次请求标识，再次提交会核对同一请求。`) });
    const save = useMutation({ mutationFn: () => { const body = { content, allowUrl, splitUrlToReply: split, mediaIds: assets.map(asset => asset.id) }; return draftId ? api<{
            draft: Draft;
        }>(`/drafts/${draftId}`, { method: 'PUT', body: JSON.stringify(body) }) : post<{
            draft: Draft;
        }>('/drafts', body); }, onSuccess: result => { setDraftId(result.draft.id); void client.invalidateQueries({ queryKey: ['drafts'] }); setNotice('草稿已保存。'); setTab('drafts'); }, onError: error => setNotice(errorMessage(error)) });
    const remove = useMutation({ mutationFn: (id: string) => api(`/drafts/${id}`, { method: 'DELETE' }), onSuccess: (_, id) => { if (id === draftId)
            setDraftId(null); void client.invalidateQueries({ queryKey: ['drafts'] }); setNotice('草稿已删除。'); }, onError: error => setNotice(errorMessage(error)) });
    const cancel = useMutation({ mutationFn: (id: string) => api(`/posts/scheduled/${id}`, { method: 'DELETE' }), onSuccess: () => { void client.invalidateQueries({ queryKey: ['scheduled'] }); setNotice('排期已取消。'); }, onError: error => setNotice(errorMessage(error)) });
    async function load(draft: Draft) { if ((content.trim() || assets.length) && JSON.stringify({ content, allowUrl, split, ids: assets.map(a => a.id) }) !== JSON.stringify({ content: draft.content, allowUrl: draft.allowUrl, split: draft.splitUrlToReply, ids: draft.mediaIds ?? [] }) && !window.confirm('载入此草稿将替换当前编辑内容，是否继续？'))
        return; mediaBusyRef.current = true; setMediaBusy(true); try {
        const restored = await restoreAssets(draft.mediaIds ?? []);
        setContent(draft.content);
        setAllowUrl(draft.allowUrl);
        setSplit(draft.splitUrlToReply);
        setDraftId(draft.id);
        setAssets(restored.assets);
        setMissingMedia(restored.missing);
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
    } if (window.confirm(`${strategy === 'schedule' ? '确认保存此发布排期？' : settings.data.mode === 'mock' ? '将进行一次演示发布。' : '确认立即发布到 X？'}\n预计合计费用 ${usd(totalMicros / 1e6)}${split && prepared.hasUrl ? '（主帖与回复合计）' : ''}`))
        publish.mutate(); }
    if (settings.error)
        return <ErrorNotice message={errorMessage(settings.error)} retry={() => void settings.refetch()}/>;
    if (!loaded)
        return <Loading label="正在恢复你的创作空间…"/>;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return <><PageHeading eyebrow="CREATE" title="发帖工作台" description="把想法写下来，预览发布效果，再安排合适的发送时间。" action={<span className="page-indicator"><PenLine size={16}/>专注创作</span>}/>{notice && <div className={`notice ${publish.error ? 'notice-error' : 'notice-info'}`} role="status"><Info size={17}/><span>{notice}</span></div>}
 <div className="compose-grid"><section className="panel editor-panel"><div className="panel-heading"><h2><PenLine size={18}/>{draftId ? '编辑草稿' : '新建帖子'}</h2><span className="muted text-small">{settings.data?.mode === 'mock' ? '演示发布' : '真实模式'}</span></div>
 {reference && <div className="inspiration-note"><div><Sparkles size={17}/><strong>创作参考</strong><button className="text-button" onClick={() => setReference(null)}>收起</button></div><p>{reference.text}</p><span>@{reference.authorHandle}</span><button className="text-button" onClick={() => { setContent(content ? `${content}\n\n${reference.text}` : reference.text); setReference(null); }}>将参考正文带入编辑器</button></div>}
 <div className="editor-body"><label className="editor-label" htmlFor="post-content">帖子正文</label><textarea id="post-content" value={content} onChange={event => setContent(event.target.value)} maxLength={10000} placeholder="今天，有什么值得分享？" rows={8} disabled={publish.isPending}/><div className="editor-bottom"><div className="quick-tags">{['#AI', '#BuildInPublic', '#开发记录'].map(tag => <button key={tag} className="tag-button" onClick={() => setContent(content + (content ? ' ' : '') + tag)} disabled={publish.isPending}>{tag}</button>)}</div><span className={`character-counter ${prepared.mainCount > 280 ? 'over-limit' : ''}`}><span className="character-ring" style={{ background: `conic-gradient(${prepared.mainCount > 280 ? '#d54b52' : '#6366f1'} ${Math.min(100, prepared.mainCount / 280 * 100)}%, #e8eaf0 0)` }}/>{prepared.mainCount} / 280</span></div></div>
 <MediaPicker assets={assets} onChange={setAssets} disabled={publish.isPending || save.isPending} onBusyChange={value => { mediaBusyRef.current = value; setMediaBusy(value); }}/>
 {missingMedia.length > 0 && <div className="notice notice-error missing-media" role="alert"><span>{missingMedia.length} 张图片无法恢复。请重新选择图片，或明确移除失效附件后再提交。</span><button className="text-button" onClick={() => setMissingMedia([])}>移除失效附件</button></div>}
 <div className={`cost-panel ${prepared.hasUrl ? 'with-url' : ''}`}><div className="cost-panel-title"><span><LinkIcon size={17}/>{prepared.hasUrl ? '正文包含链接' : '发布费用预估'}</span><strong>{totalMicros === null ? '费用待配置' : usd(totalMicros / 1e6)}</strong></div><p>{settings.data?.mode === 'mock' ? '当前为合成演示模式，不向 X 发送内容。' : '按文本、图片上传、替代文本及回复的配置费率合计估算。'}</p>{prepared.hasUrl && <div className="url-options"><label><input type="radio" name="url-strategy" checked={!split && allowUrl} onChange={() => { setSplit(false); setAllowUrl(true); }} disabled={publish.isPending}/>保留正文链接</label><label><input type="radio" name="url-strategy" checked={split} onChange={() => { setSplit(true); setAllowUrl(false); }} disabled={publish.isPending}/>链接放入首条回复</label>{split && <span>主帖与回复分别计费 · 回复 {prepared.replyCount} / 280 字符</span>}</div>}</div>
 <div className="publish-strategy"><label><input type="radio" name="publish-strategy" checked={strategy === 'now'} onChange={() => setStrategy('now')} disabled={publish.isPending}/><Send size={16}/>立即发布</label><label><input type="radio" name="publish-strategy" checked={strategy === 'schedule'} onChange={() => setStrategy('schedule')} disabled={publish.isPending}/><CalendarClock size={16}/>定时发布</label>{strategy === 'schedule' && <div className="schedule-time"><label htmlFor="scheduled-at">发送日期与时间</label><input id="scheduled-at" type="datetime-local" value={scheduledAt} min={localDateTime(new Date())} onChange={event => setScheduledAt(event.target.value)} disabled={publish.isPending}/><span>当前时区：{timezone}</span></div>}</div>
 <div className="publish-actions"><button className="button button-secondary" disabled={save.isPending || publish.isPending || mediaBusy || Boolean(missingMedia.length)} onClick={() => save.mutate()}>{save.isPending ? <LoaderCircle size={17} className="spin"/> : <Save size={17}/>}保存草稿</button><button className="button button-primary" disabled={!valid || publish.isPending || !settings.data || locked || mediaBusy || totalMicros === null} onClick={submit}>{publish.isPending ? <LoaderCircle size={17} className="spin"/> : locked ? <Check size={17}/> : strategy === 'schedule' ? <CalendarClock size={17}/> : <Send size={17}/>} {publish.isPending ? '正在提交…' : locked ? '已提交 · 查看记录' : strategy === 'schedule' ? '保存排期' : settings.data?.mode === 'mock' ? '演示发布' : '立即发布'}</button></div>{locked && <p className="submission-note">这段内容已有发布请求，请在右侧核对记录。修改内容、图片或时间会开始新的请求。</p>}
 </section><div className="compose-right"><section className="panel preview-panel"><div className="panel-heading"><h2><FileText size={18}/>实时预览</h2><span className="subtle-badge">X 帖子样式</span></div><div className="tweet-preview"><div className="preview-author"><span className="preview-avatar">X</span><div><strong>你的账号<span className="verified-icon">✓</span></strong><span>@your_handle · 刚刚</span></div><span className="preview-more">···</span></div><p className={content ? '' : 'placeholder'}>{prepared.main || (assets.length ? '' : '你的想法，将在这里呈现。')}</p>{assets.length > 0 && <div className={`preview-media-grid media-count-${assets.length}`}>{assets.map((asset, index) => <img key={asset.id} src={appPath(`/api/backend/v1/media/${asset.id}/content`)} alt={asset.alt || `帖子图片 ${index + 1}`}/>)}</div>}<div className="preview-metrics"><MessageCircle size={16}/><Repeat2 size={16}/><Heart size={16}/><Eye size={16}/></div>{prepared.reply && <div className="reply-preview"><span className="preview-avatar small">X</span><div><strong>你的账号 <span>@your_handle</span></strong><p>{prepared.reply}</p></div></div>}</div></section>
 <section className="panel queue-panel"><div className="panel-heading"><div className="tabs"><button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}><Clock3 size={16}/>发布记录</button><button className={tab === 'scheduled' ? 'active' : ''} onClick={() => setTab('scheduled')}><CalendarClock size={16}/>待发送</button><button className={tab === 'drafts' ? 'active' : ''} onClick={() => setTab('drafts')}><FileText size={16}/>草稿箱{drafts.data?.drafts.length ? <span className="count-badge">{drafts.data.drafts.length}</span> : null}</button></div><button className="icon-button" aria-label="刷新记录" onClick={() => { void tasks.refetch(); void drafts.refetch(); void scheduled.refetch(); }}><RefreshCw size={16}/></button></div>
 {tab === 'history' ? (tasks.isPending ? <Loading /> : tasks.error ? <div className="panel-notice"><ErrorNotice message={errorMessage(tasks.error)}/></div> : tasks.data?.tasks.length ? <div className="queue-items">{tasks.data.tasks.map(task => <div className="queue-item" key={task.id}><div className="queue-item-meta"><span className={`status-badge status-${task.status}`}>{statusLabels[task.status] ?? task.status}</span><span>{dateTime(task.createdAt)}</span></div><p>{task.content || '图片帖子'}</p><MediaSummary ids={task.mediaIds ?? []}/><div className="queue-item-footer"><span>预计合计 {usd(task.estimatedCostMicros / 1e6)} · {task.mode === 'mock' ? '演示' : '真实'}</span>{task.publishedTweetId && task.mode === 'live' && <a target="_blank" rel="noopener noreferrer" href={`https://x.com/i/status/${encodeURIComponent(task.publishedTweetId)}`}><ExternalLink size={14}/>查看原帖</a>}</div>{['uncertain', 'partial'].includes(task.status) && <div className="task-warning">请核对 X 账号记录；当前请求不会自动重发主帖。</div>}</div>)}</div> : <Empty title="还没有发布记录" description="提交第一条帖子后，可以在这里核对状态。"/>) : tab === 'scheduled' ? (scheduled.isPending ? <Loading /> : scheduled.error ? <div className="panel-notice"><ErrorNotice message={errorMessage(scheduled.error)} retry={() => void scheduled.refetch()}/></div> : scheduled.data?.scheduled.length ? <div className="queue-items">{scheduled.data.scheduled.map(item => <div className="queue-item" key={item.id}><div className="queue-item-meta"><span className={`status-badge status-${item.status}`}>{statusLabels[item.status] ?? item.status}</span><span>{dateTime(item.scheduledAt)}</span></div><p>{item.content || '图片帖子'}</p><MediaSummary ids={item.mediaIds}/><div className="queue-item-footer"><span>发送时间 · {timezone}</span>{['scheduled', 'blocked'].includes(item.status) && <button className="text-button" onClick={() => { if (window.confirm('取消此发布排期？'))
        cancel.mutate(item.id); }} disabled={cancel.isPending}>取消排期</button>}</div>{item.error && <div className="task-warning">{item.status === 'uncertain' ? '发布结果未确认，请核对账号记录。' : item.status === 'blocked' ? '预算或服务配置暂不可用，恢复后继续处理。' : '此任务未完成，请核对运行记录。'}</div>}</div>)}</div> : <Empty title="安排下一次发布" description="选择定时发布，内容将在指定时间进入发送流程。"/>) : (drafts.isPending ? <Loading /> : drafts.error ? <div className="panel-notice"><ErrorNotice message={errorMessage(drafts.error)}/></div> : drafts.data?.drafts.length ? <div className="queue-items">{drafts.data.drafts.map(draft => <div className="queue-item" key={draft.id}><div className="queue-item-meta"><span className="status-badge status-draft">草稿</span><span>{dateTime(draft.updatedAt)}</span></div><button className="draft-content" onClick={() => void load(draft)}>{draft.content || (draft.mediaIds?.length ? '图片草稿' : '空白草稿')}</button><MediaSummary ids={draft.mediaIds ?? []}/><div className="queue-item-footer"><button className="text-button" onClick={() => void load(draft)}>继续编辑</button><button className="icon-button" aria-label="删除草稿" onClick={() => { if (window.confirm('删除此草稿？'))
        remove.mutate(draft.id); }} disabled={remove.isPending}><Trash2 size={15}/></button></div></div>)}</div> : <Empty title="先把灵感存下来" description="未完成的内容，可以保存为草稿。"/>)}</section>
 </div></div></>;
}
function MediaSummary({ ids }: {
    ids: string[];
}) { return ids.length ? <span className="queue-media-summary"><ImagePlus size={14}/>{ids.length} 张图片</span> : null; }
export default function ComposePage() { return <Suspense fallback={<Loading />}><Composer /></Suspense>; }
