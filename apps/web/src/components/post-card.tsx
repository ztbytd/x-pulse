'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Heart, Repeat2, MessageCircle, Eye, Bookmark as BookmarkIcon, Copy, ExternalLink, Sparkles, Check, Flame } from 'lucide-react';
import { api, post, errorMessage } from '../lib/api';
import type { Post, Bookmark, Session } from '../lib/types';
import { safeHttpUrl } from '../lib/format';
import { useI18n } from '../i18n';
import styles from './post-card.module.css';
function safeAvatarUrl(value?: string) {
    try { const url = new URL(value ?? ''); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null; }
    catch { return null; }
}
export function PostCard({ post: tweet, rank }: {
    post: Post;
    rank?: number;
}) {
    const { t, number, relativeTime } = useI18n('content');
    const router = useRouter(), client = useQueryClient();
    const [expanded, setExpanded] = useState(false), [copied, setCopied] = useState(false), [notice, setNotice] = useState('');
    const [truncated, setTruncated] = useState(false), [failedAvatar, setFailedAvatar] = useState<string | null>(null);
    const textRef = useRef<HTMLDivElement>(null);
    const avatarUrl = safeAvatarUrl(tweet.authorAvatarUrl);
    useEffect(() => {
        if (expanded || !textRef.current) return;
        const element = textRef.current;
        const update = () => setTruncated(element.scrollHeight > element.clientHeight + 1);
        update();
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
    }, [tweet.text, expanded]);
    const bookmarks = useQuery({ queryKey: ['bookmarks'], queryFn: () => api<{
            bookmarks: Bookmark[];
        }>('/bookmarks') });
    const session = useQuery({ queryKey: ['session'], queryFn: () => api<Session>('/auth/session') });
    const tweetUrl = safeHttpUrl(tweet.url), mediaUrls = tweet.mediaUrls.map(safeHttpUrl).filter((value): value is string => Boolean(value));
    const saved = bookmarks.data?.bookmarks.find(item => item.post.id === tweet.id);
    const save = useMutation({ mutationFn: () => saved ? api(`/bookmarks/${saved.id}`, { method: 'DELETE' }) : post('/bookmarks', { post: tweet }), onSuccess: () => { void client.invalidateQueries({ queryKey: ['bookmarks'] }); setNotice(saved ? '已取消收藏' : '已加入收藏'); }, onError: e => setNotice(errorMessage(e)) });
    async function copy() { try {
        await navigator.clipboard.writeText(tweet.text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
    }
    catch {
        setNotice('复制失败，请选中文本后复制。');
    } }
    function inspire() { if (!session.data?.authenticated || !session.data.user)
        return; const namespace = `${session.data.mode}:${session.data.user.username}`; sessionStorage.setItem(`xpulse-inspiration:${namespace}`, JSON.stringify({ text: tweet.text, authorHandle: tweet.authorHandle, url: tweetUrl ?? '' })); router.push('/compose?inspiration=1'); }
    return <article className={`post-card ${styles.card} ${mediaUrls.length ? styles.hasMedia : ''}`}>
 <div className="post-card-header"><span className={`author-avatar avatar-${(rank ?? 1) % 5}`}>{avatarUrl && failedAvatar !== avatarUrl ? <img src={avatarUrl} alt={t('{name}的头像', { name: tweet.authorName || tweet.authorHandle })} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailedAvatar(avatarUrl)}/> : Array.from(tweet.authorName.trim() || tweet.authorHandle)[0] || '?'}</span><div className="author-info"><strong>{tweet.authorName}</strong><span>@{tweet.authorHandle}<span className="meta-separator">·</span>{relativeTime(tweet.createdAt)}</span></div>{rank && <span className={`rank-badge ${rank <= 3 ? `rank-${rank}` : ''}`}>#{number(rank).padStart(2, number(0))}</span>}</div>
 <div className={`${styles.body} ${mediaUrls.length ? styles.withMedia : ''}`}>
   <div className={styles.copy}><div ref={textRef} className={`post-text ${expanded ? 'expanded' : ''}`}>{tweet.text}</div>{(truncated || expanded) && <button className="text-button expand-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{t(expanded ? '收起' : '展开全文')}</button>}</div>
   {mediaUrls.length > 0 && <div className={`post-media ${styles.media}`} data-count={Math.min(mediaUrls.length, 4)}>{mediaUrls.slice(0, 4).map((url, i) => <a key={`${url}-${i}`} href={url} target="_blank" rel="noopener noreferrer" aria-label={t('打开第{count}张图片', { count: number(i + 1) })}><img src={url} alt={t('帖子附图 {count}', { count: number(i + 1) })} loading="lazy"/></a>)}</div>}
 </div>
 <div className={styles.footer}>
 <div className="post-metrics"><span title={t('点赞')}><Heart size={15}/>{number(tweet.likes)}</span><span title={t('转发')}><Repeat2 size={15}/>{number(tweet.retweets)}</span><span title={t('回复')}><MessageCircle size={15}/>{number(tweet.replies)}</span><span title={t('浏览')}><Eye size={15}/>{number(tweet.views)}</span><span className="heat-score" title={t('综合热度')}><Flame size={15}/>{number(tweet.hotScore ?? 0)}</span></div>
 <div className="post-card-actions"><a href={tweetUrl ?? undefined} aria-disabled={!tweetUrl} target="_blank" rel="noopener noreferrer" className="post-action" aria-label={t('打开原帖')} title={t('打开原帖')}><ExternalLink size={16}/><span>{t('原帖')}</span></a><button className="post-action" onClick={() => void copy()} title={t('复制正文')}>{copied ? <Check size={16}/> : <Copy size={16}/>}<span>{t(copied ? '已复制' : '复制')}</span></button><button className={`post-action ${saved ? 'is-saved' : ''}`} disabled={save.isPending || bookmarks.isPending} onClick={() => save.mutate()} aria-label={t(saved ? '取消收藏' : '收藏帖子')}><BookmarkIcon size={16} fill={saved ? 'currentColor' : 'none'}/><span>{t(saved ? '已收藏' : '收藏')}</span></button><button className="post-action inspiration-action" onClick={inspire} disabled={!session.data?.authenticated}><Sparkles size={16}/><span>{t('灵感创作')}</span></button></div>
 </div>
 {notice && <div className="inline-feedback" role="status">{t(notice)}</div>}
 </article>;
}
