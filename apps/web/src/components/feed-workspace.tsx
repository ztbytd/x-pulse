'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { RefreshCw, TrendingUp, Heart, Eye, Layers3, LayoutGrid, List, Bookmark as BookmarkIcon, Flame, Clock3, SlidersHorizontal } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { FeedResult, Trend, Settings, Bookmark, Preferences } from '../lib/types';
import { useI18n } from '../i18n';
import { PostCard } from './post-card';
import postStyles from './post-card.module.css';
import { Empty, ErrorNotice, Loading, StatCard } from './ui';
export function FeedWorkspace({ source = 'global', keyword = '' }: {
    source?: 'global' | 'keyword';
    keyword?: string;
}) {
    const { t, number, usd, relativeTime } = useI18n('content');
    const client = useQueryClient();
    const [limit, setLimit] = useState('20'), [lang, setLang] = useState(''), [windowHours, setWindowHours] = useState('24'), [minLikes, setMinLikes] = useState('100'), [sortBy, setSortBy] = useState('score'), [excludeReplies, setExcludeReplies] = useState(true), [excludeRetweets, setExcludeRetweets] = useState(true), [grid, setGrid] = useState(false), [tab, setTab] = useState<'feed' | 'saved'>('feed'), [refreshError, setRefreshError] = useState('');
    useEffect(() => { try { setGrid(localStorage.getItem('xpulse-feed-view') === 'grid'); } catch { /* Use the compact default if storage is unavailable. */ } }, []);
    function selectView(nextGrid: boolean) {
        setGrid(nextGrid);
        try { localStorage.setItem('xpulse-feed-view', nextGrid ? 'grid' : 'list'); } catch { /* The current view still works without persistence. */ }
    }
    const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<Settings>('/settings') });
    const prefs = useQuery({ queryKey: ['preferences'], queryFn: () => api<Preferences>('/preferences') });
    const woeid = source === 'global' ? 1 : (prefs.data?.defaultWoeid ?? 1);
    const params = new URLSearchParams({ limit, minLikes, sortBy, windowHours, excludeReplies: String(excludeReplies), excludeRetweets: String(excludeRetweets), woeid: String(woeid) });
    if (lang)
        params.set('lang', lang);
    if (source === 'keyword')
        params.set('q', keyword);
    const path = `/${source === 'global' ? 'hot' : 'search'}/posts?${params}`;
    const key = ['feed', source, params.toString()];
    const feed = useQuery({ queryKey: key, queryFn: () => api<FeedResult>(path), enabled: source === 'global' || Boolean(keyword.trim()) });
    const trends = useQuery({ queryKey: ['trends', prefs.data?.defaultWoeid ?? 1], queryFn: () => api<{
            trends: Trend[];
            meta: FeedResult['meta'];
        }>(`/hot/trends?woeid=${prefs.data?.defaultWoeid ?? 1}`), enabled: source === 'global' });
    const bookmarks = useQuery({ queryKey: ['bookmarks'], queryFn: () => api<{
            bookmarks: Bookmark[];
        }>('/bookmarks') });
    const force = useMutation({ mutationFn: () => api<FeedResult>(`${path}&forceRefresh=true`), onSuccess: data => { client.setQueryData(key, data); void client.invalidateQueries({ queryKey: ['billing'] }); setRefreshError(''); }, onError: error => setRefreshError(errorMessage(error)) });
    useEffect(() => { if ((feed.data?.meta.estimatedCostUsd ?? 0) > 0)
        void client.invalidateQueries({ queryKey: ['billing'] }); }, [feed.dataUpdatedAt, feed.data?.meta.estimatedCostUsd, client]);
    useEffect(() => { if ((trends.data?.meta.estimatedCostUsd ?? 0) > 0)
        void client.invalidateQueries({ queryKey: ['billing'] }); }, [trends.dataUpdatedAt, trends.data?.meta.estimatedCostUsd, client]);
    useEffect(() => { setTab('feed'); }, [keyword]);
    const posts = tab === 'saved' ? (bookmarks.data?.bookmarks.map(item => item.post) ?? []) : (feed.data?.posts ?? []);
    const average = posts.length ? posts.reduce((sum, p) => sum + p.likes, 0) / posts.length : 0;
    const totalViews = posts.reduce((sum, p) => sum + p.views, 0);
    function refresh() { const price = settings.data?.pricing.readPageCostMicros; if (price === undefined) {
        setRefreshError('暂时无法读取刷新费用，请稍后重试。');
        return;
    } if (window.confirm(t('重新获取候选数据预计消耗 {cost}，是否继续？', { cost: usd(price / 1e6) })))
        force.mutate(); }
    return <>
 {source === 'global' && <section className={`trends-section ${postStyles.trends}`}><div className="section-label"><TrendingUp size={17}/><strong>{t('正在热议')}</strong></div>{trends.error ? <span className="muted text-small">{t('趋势暂不可用')}</span> : <div className="trend-chips">{trends.data?.trends.map((trend, i) => <Link className="trend-chip" href={`/search?q=${encodeURIComponent(trend.query)}`} key={`${trend.name}-${i}`}><span className="trend-order">{number(i + 1)}</span>{trend.name}<TrendingUp size={13}/></Link>)}{trends.isPending && <span className="muted">{t('正在获取趋势…')}</span>}</div>}</section>}
 <div className="stats-grid stats-grid-three"><StatCard label={t('当前展示')} value={t('{count} 条', { count: number(posts.length) })} detail={t('搜索候选集中的热门内容')} icon={<Layers3 size={19}/>}/><StatCard label={t('平均点赞')} value={posts.length ? number(average) : '—'} icon={<Heart size={19}/>}/><StatCard label={t('累计浏览')} value={posts.length ? number(totalViews) : '—'} icon={<Eye size={19}/>}/></div>
 <section className="panel feed-panel"><div className="panel-heading feed-panel-heading"><div className="tabs"><button className={tab === 'feed' ? 'active' : ''} onClick={() => setTab('feed')}><Flame size={17}/>{t(source === 'global' ? '热门候选集' : '搜索结果')}</button><button className={tab === 'saved' ? 'active' : ''} onClick={() => setTab('saved')}><BookmarkIcon size={16}/>{t('我的收藏')}{Boolean(bookmarks.data?.bookmarks.length) && <span className="count-badge">{number(bookmarks.data?.bookmarks.length ?? 0)}</span>}</button></div><div className="view-toggle"><button className={grid ? 'active' : ''} aria-label={t('网格视图')} aria-pressed={grid} onClick={() => selectView(true)}><LayoutGrid size={17}/></button><button className={!grid ? 'active' : ''} aria-label={t('列表视图')} aria-pressed={!grid} onClick={() => selectView(false)}><List size={18}/></button></div></div>
 {tab === 'feed' && <div className="filter-toolbar"><div className="segmented" aria-label={t('展示数量')}>{['10', '20'].map(value => <button key={value} className={limit === value ? 'active' : ''} aria-pressed={limit === value} onClick={() => setLimit(value)}>{t('Top {count}', { count: number(Number(value)) })}</button>)}</div><label className="filter-field"><span>{t('语言')}</span><select value={lang} onChange={e => setLang(e.target.value)}><option value="">{t('全部语言')}</option><option value="zh">{t('中文')}</option><option value="en">{t('英文')}</option><option value="ja">{t('日文')}</option></select></label><label className="filter-field"><span>{t('时间范围')}</span><select value={windowHours} onChange={e => setWindowHours(e.target.value)}><option value="24">{t('近 {count} 小时', { count: number(24) })}</option><option value="168">{t('近 {count} 天', { count: number(7) })}</option></select></label><label className="filter-field"><span>{t('最低点赞')}</span><select value={minLikes} onChange={e => setMinLikes(e.target.value)}><option value="100">{t('{count} 赞', { count: number(100) })}</option><option value="500">{t('{count} 赞', { count: number(500) })}</option><option value="2000">{t('{count} 赞', { count: number(2000) })}</option><option value="5000">{t('{count} 赞', { count: number(5000) })}</option></select></label><label className="filter-field"><span>{t('排序方式')}</span><select value={sortBy} onChange={e => setSortBy(e.target.value)}><option value="score">{t('综合热度')}</option><option value="likes">{t('点赞最多')}</option><option value="retweets">{t('转发最多')}</option><option value="views">{t('浏览最多')}</option></select></label><button className="button button-secondary refresh-button" onClick={refresh} disabled={force.isPending || settings.isPending || !keyword && source === 'keyword'}><RefreshCw size={16} className={force.isPending ? 'spin' : ''}/>{t('刷新')}</button></div>}
 {source === 'keyword' && tab === 'feed' && <div className="advanced-filters"><SlidersHorizontal size={16}/><span>{t('筛选条件')}</span><label><input type="checkbox" checked={excludeReplies} onChange={e => setExcludeReplies(e.target.checked)}/>{t('排除回复')}</label><label><input type="checkbox" checked={excludeRetweets} onChange={e => setExcludeRetweets(e.target.checked)}/>{t('排除转推')}</label></div>}
 {tab === 'feed' && feed.data && <div className={`data-state ${feed.data.meta.stale ? 'is-stale' : ''}`}><Clock3 size={14}/><span>{t(feed.data.meta.stale ? '历史快照 · {time}' : feed.data.meta.fromCache ? '来自缓存 · {time}' : '刚刚获取 · {time}', { time: relativeTime(feed.data.meta.cachedAt) })}</span><span className="data-state-cost">{t('本次费用 {cost}', { cost: usd(feed.data.meta.estimatedCostUsd) })}</span></div>}
 {refreshError && <div className="panel-notice"><ErrorNotice message={t(refreshError)}/></div>}
 {tab === 'feed' && feed.error ? <div className="panel-notice"><ErrorNotice message={errorMessage(feed.error)} retry={() => void feed.refetch()}/></div> : tab === 'saved' && bookmarks.error ? <div className="panel-notice"><ErrorNotice message={errorMessage(bookmarks.error)} retry={() => void bookmarks.refetch()}/></div> : (tab === 'feed' && feed.isFetching && !feed.data) || (tab === 'saved' && bookmarks.isPending) ? <Loading label={t('正在加载帖子…')}/> : posts.length ? <div className={`posts-grid ${grid ? '' : `list-view ${postStyles.list}`}`}>{posts.map((tweet, index) => <PostCard key={tweet.id} post={tweet} rank={tab === 'feed' ? index + 1 : undefined}/>)}</div> : <Empty title={t(tab === 'saved' ? '暂无收藏' : source === 'keyword' && !keyword ? '请输入关键词' : '暂无符合条件的帖子')} description={t(tab === 'saved' ? '点击帖子上的收藏按钮保存。' : source === 'keyword' && !keyword ? '输入关键词，查看相关的热门讨论。' : '试试降低点赞门槛，或切换语言与时间范围。')}/>}
 <div className="panel-footer"><span>{t(tab === 'saved' ? '已收藏帖子' : '基于候选集的本地热度排序')}</span><span>{t('共 {count} 条', { count: number(posts.length) })}</span></div></section>
 </>;
}
