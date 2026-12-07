'use client';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Search, Plus, Radar, Trash2, BookmarkPlus, Tag, Pencil, X, Clock3, PauseCircle, CheckCircle2 } from 'lucide-react';
import { api, post, errorMessage } from '../../../lib/api';
import type { Keyword } from '../../../lib/types';
import { useI18n } from '../../../i18n';
import { PageHeading, ErrorNotice, Loading } from '../../../components/ui';
import { FeedWorkspace } from '../../../components/feed-workspace';
type TopicEdit = {
    id: string;
    keyword: string;
    minLikes: string;
    lang: string;
    cronIntervalMin: string;
    isActive: boolean;
};
function SearchContent() {
    const { t, number, relativeTime } = useI18n('content');
    const params = useSearchParams(), router = useRouter(), client = useQueryClient();
    const query = params.get('q') ?? '';
    const [input, setInput] = useState(query), [notice, setNotice] = useState(''), [editing, setEditing] = useState<TopicEdit | null>(null), [editError, setEditError] = useState('');
    useEffect(() => setInput(query), [query]);
    const keywords = useQuery({ queryKey: ['keywords'], queryFn: () => api<{
            keywords: Keyword[];
            pollingEnabled: boolean;
        }>('/keywords'), refetchInterval: 30000 });
    const add = useMutation({ mutationFn: () => post('/keywords', { keyword: input.trim(), minLikes: 100, lang: '', cronIntervalMin: 120 }), onSuccess: () => { void client.invalidateQueries({ queryKey: ['keywords'] }); setNotice('已保存专题，可随时查看相关讨论。'); }, onError: error => setNotice(errorMessage(error)) });
    const remove = useMutation({ mutationFn: (id: string) => api(`/keywords/${id}`, { method: 'DELETE' }), onSuccess: () => void client.invalidateQueries({ queryKey: ['keywords'] }), onError: error => setNotice(errorMessage(error)) });
    const update = useMutation({ mutationFn: (topic: TopicEdit) => api(`/keywords/${topic.id}`, { method: 'PUT', body: JSON.stringify({ keyword: topic.keyword.trim(), minLikes: Number(topic.minLikes), lang: topic.lang, cronIntervalMin: Number(topic.cronIntervalMin), isActive: topic.isActive }) }), onSuccess: () => { void client.invalidateQueries({ queryKey: ['keywords'] }); setEditing(null); setNotice('专题设置已更新。'); }, onError: error => setEditError(errorMessage(error)) });
    function search(event: FormEvent) { event.preventDefault(); if (input.trim())
        router.push(`/search?q=${encodeURIComponent(input.trim())}`); }
    function edit(topic: Keyword) { setEditError(''); setEditing({ id: topic.id, keyword: topic.keyword, minLikes: String(topic.minLikes), lang: topic.lang, cronIntervalMin: String(topic.cronIntervalMin), isActive: topic.isActive }); }
    function saveEdit(event: FormEvent) { event.preventDefault(); if (!editing)
        return; if (!/^\d+$/.test(editing.minLikes) || Number(editing.minLikes) > 1000000000) {
        setEditError('请输入有效的最低点赞门槛。');
        return;
    } update.mutate(editing); }
    return <><PageHeading title={t('关键词雷达')}/>
 <section className="panel radar-topics"><div className="panel-heading"><h2><Radar size={18}/>{t('我的监控专题')}</h2><span className="muted text-small">{t(keywords.data?.pollingEnabled ? '按专题周期巡检' : '按需查询 · 可配置巡检周期')}</span></div><div className="topic-cards">{keywords.data?.keywords.map(item => <div className={`topic-card ${query === item.keyword ? 'active' : ''}`} key={item.id}><button className="topic-open" onClick={() => router.push(`/search?q=${encodeURIComponent(item.keyword)}`)}><span className="topic-icon"><Tag size={18}/></span><strong>{item.keyword}</strong><span>{t('最低 {count} 赞 · {language}', { count: number(item.minLikes), language: t(({ zh: '中文', en: '英文', ja: '日文' } as Record<string, string>)[item.lang] ?? (item.lang || '全部语言')) })}</span><span className={`topic-status-line ${item.isActive ? '' : 'topic-paused'}`}>{item.isActive ? <CheckCircle2 size={13}/> : <PauseCircle size={13}/>} {t(item.isActive ? '已启用 · 每 {count} 分钟' : '已暂停 · 每 {count} 分钟', { count: number(item.cronIntervalMin) })}</span><span className="topic-status-line"><Clock3 size={13}/>{item.lastFetchedAt ? t('最近巡检 {time}', { time: relativeTime(item.lastFetchedAt) }) : t('尚未完成巡检')}</span></button><button className="icon-button topic-edit-button" aria-label={t('编辑专题 {keyword}', { keyword: item.keyword })} onClick={() => edit(item)}><Pencil size={14}/></button><button className="icon-button" aria-label={t('删除专题 {keyword}', { keyword: item.keyword })} onClick={() => { if (window.confirm(t('删除专题“{keyword}”？', { keyword: item.keyword })))
        remove.mutate(item.id); }} disabled={remove.isPending}><Trash2 size={15}/></button></div>)}{!keywords.data?.keywords.length && <div className="topic-placeholder"><BookmarkPlus size={20}/><span>{t('搜索一个关键词，将它保存为专题。')}</span></div>}</div>{keywords.error && <div className="panel-notice"><ErrorNotice message={errorMessage(keywords.error)} retry={() => void keywords.refetch()}/></div>}</section>
 <form className="search-form" onSubmit={search}><div className="search-input-wrap"><Search size={21}/><input aria-label={t('搜索关键词')} value={input} maxLength={500} onChange={event => setInput(event.target.value)} placeholder={t('搜索关键词、话题或组合语法，例如 AI Agent')}/></div><button className="button button-primary" type="submit" disabled={!input.trim()}><Search size={17}/>{t('查找热帖')}</button><button className="button button-secondary" type="button" onClick={() => add.mutate()} disabled={!input.trim() || input.trim().length > 200 || add.isPending}><Plus size={17}/>{t('保存专题')}</button></form>
 {notice && <div className="notice notice-info" role="status">{t(notice)}</div>}<FeedWorkspace source="keyword" keyword={query}/>
 {editing && <div className="topic-edit-overlay" onClick={event => { if (event.target === event.currentTarget && !update.isPending)
        setEditing(null); }}><section role="dialog" aria-modal="true" aria-labelledby="topic-edit-title" className="topic-edit-dialog" onKeyDown={event => { if (event.key === 'Escape' && !update.isPending)
        setEditing(null); }}><button className="icon-button" style={{ float: 'right' }} aria-label={t('关闭专题编辑')} onClick={() => setEditing(null)} disabled={update.isPending}><X size={19}/></button><h2 id="topic-edit-title">{t('编辑监控专题')}</h2><form onSubmit={saveEdit}><div className="topic-edit-fields"><label className="form-field"><span>{t('专题关键词')}</span><input autoFocus required maxLength={200} value={editing.keyword} onChange={event => setEditing({ ...editing, keyword: event.target.value })}/></label><label className="form-field"><span>{t('最低点赞')}</span><input required inputMode="numeric" value={editing.minLikes} onChange={event => setEditing({ ...editing, minLikes: event.target.value })}/></label><label className="form-field"><span>{t('语言')}</span><select value={editing.lang} onChange={event => setEditing({ ...editing, lang: event.target.value })}><option value="">{t('全部语言')}</option><option value="zh">{t('中文')}</option><option value="en">{t('英文')}</option><option value="ja">{t('日文')}</option></select></label><label className="form-field"><span>{t('基础巡检周期')}</span><select value={editing.cronIntervalMin} onChange={event => setEditing({ ...editing, cronIntervalMin: event.target.value })}>{[15, 30, 60, 120, 360, 720, 1440].map(minutes => <option key={minutes} value={minutes}>{minutes < 60 ? t('{count} 分钟', { count: number(minutes) }) : t('{count} 小时', { count: number(minutes / 60) })}</option>)}</select></label></div><label className="topic-edit-active"><input type="checkbox" checked={editing.isActive} onChange={event => setEditing({ ...editing, isActive: event.target.checked })}/>{t('启用此专题巡检')}</label>{editError && <ErrorNotice message={t(editError)}/>}<div className="topic-edit-actions"><button className="button button-secondary" type="button" onClick={() => setEditing(null)} disabled={update.isPending}>{t('取消')}</button><button className="button button-primary" disabled={update.isPending || !editing.keyword.trim()}>{t('保存专题设置')}</button></div></form></section></div>}
 </>;
}
export default function SearchPage() { return <Suspense fallback={<Loading />}><SearchContent /></Suspense>; }
