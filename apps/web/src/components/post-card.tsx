'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Heart, Repeat2, MessageCircle, Eye, Bookmark as BookmarkIcon, Copy, ExternalLink, Sparkles, Check, Flame } from 'lucide-react';
import { api, post, errorMessage } from '../lib/api';
import type { Post, Bookmark, Session } from '../lib/types';
import { number, relativeTime, safeHttpUrl } from '../lib/format';
export function PostCard({ post: tweet, rank }: {
    post: Post;
    rank?: number;
}) {
    const router = useRouter(), client = useQueryClient();
    const [expanded, setExpanded] = useState(false), [copied, setCopied] = useState(false), [notice, setNotice] = useState('');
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
    return <article className="post-card">
 <div className="post-card-header"><span className={`author-avatar avatar-${(rank ?? 1) % 5}`}>{tweet.authorName.slice(0, 1)}</span><div className="author-info"><strong>{tweet.authorName}</strong><span>@{tweet.authorHandle}<span className="meta-separator">·</span>{relativeTime(tweet.createdAt)}</span></div>{rank && <span className={`rank-badge ${rank <= 3 ? `rank-${rank}` : ''}`}>#{String(rank).padStart(2, '0')}</span>}</div>
 <div className={`post-text ${expanded ? 'expanded' : ''}`}>{tweet.text}</div>{tweet.text.length > 230 && <button className="text-button expand-button" onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : '展开全文'}</button>}
 {mediaUrls.length > 0 && <div className="post-media">{mediaUrls.slice(0, 4).map((url, i) => <a key={`${url}-${i}`} href={url} target="_blank" rel="noopener noreferrer" aria-label={`打开第${i + 1}张图片`}><img src={url} alt={`帖子附图 ${i + 1}`} loading="lazy"/></a>)}</div>}
 <div className="post-metrics"><span title="点赞"><Heart size={15}/>{number(tweet.likes)}</span><span title="转发"><Repeat2 size={15}/>{number(tweet.retweets)}</span><span title="回复"><MessageCircle size={15}/>{number(tweet.replies)}</span><span title="浏览"><Eye size={15}/>{number(tweet.views)}</span><span className="heat-score" title="综合热度"><Flame size={15}/>{number(tweet.hotScore ?? 0)}</span></div>
 <div className="post-card-actions"><a href={tweetUrl ?? undefined} aria-disabled={!tweetUrl} target="_blank" rel="noopener noreferrer" className="post-action" aria-label="打开原帖" title="打开原帖"><ExternalLink size={16}/><span>原帖</span></a><button className="post-action" onClick={() => void copy()} title="复制正文">{copied ? <Check size={16}/> : <Copy size={16}/>}<span>{copied ? '已复制' : '复制'}</span></button><button className={`post-action ${saved ? 'is-saved' : ''}`} disabled={save.isPending || bookmarks.isPending} onClick={() => save.mutate()} aria-label={saved ? '取消收藏' : '收藏帖子'}><BookmarkIcon size={16} fill={saved ? 'currentColor' : 'none'}/><span>{saved ? '已收藏' : '收藏'}</span></button><button className="post-action inspiration-action" onClick={inspire} disabled={!session.data?.authenticated}><Sparkles size={16}/><span>灵感创作</span></button></div>
 {notice && <div className="inline-feedback" role="status">{notice}</div>}
 </article>;
}
