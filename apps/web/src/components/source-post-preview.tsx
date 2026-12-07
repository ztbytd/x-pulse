'use client';

import { ExternalLink, Heart, MessageCircle, Repeat2, Eye } from 'lucide-react';
import type { Post, PostMedia } from '../lib/types';
import { dateTime, number } from '../lib/format';
import styles from './source-post-preview.module.css';

function secureUrl(value: string | undefined): string | null {
  if (!value || value.length > 4096) return null;
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null; } catch { return null; }
}
function safeDate(value: string) { return Number.isFinite(Date.parse(value)) ? dateTime(value) : '时间未标注'; }

export function SourcePostPreview({ post }: { post: Post }) {
  const link = secureUrl(post.url);
  const media: PostMedia[] = post.media?.length ? post.media : (post.mediaUrls ?? []).map(url => ({ type: 'photo', url }));
  return <article className={styles.post} aria-label={'来源帖子 @' + post.authorHandle}>
    <div className={styles.header}><div><strong>{post.authorName || post.authorHandle}</strong><span>@{post.authorHandle} · {safeDate(post.createdAt)}</span></div>{link && <a href={link} target="_blank" rel="noopener noreferrer"><ExternalLink size={12}/>原帖</a>}</div>
    <p className={styles.body}>{post.text}</p>
    {media.length > 0 && <div className={styles.media}>{media.map((item, index) => {
      const url = secureUrl(item.url), poster = secureUrl(item.previewUrl);
      if (!url) return null;
      return <figure key={item.type + ':' + url + ':' + index}>{item.type === 'photo' ? <a href={url} target="_blank" rel="noopener noreferrer"><img src={url} alt={item.altText || '原帖图片 ' + (index + 1)} loading="lazy"/></a> : <video aria-label={item.altText || '原帖视频 ' + (index + 1)} src={url} poster={poster ?? undefined} controls preload="none" playsInline loop={item.type === 'animated_gif'} muted={item.type === 'animated_gif'}/>}<figcaption>{item.type === 'photo' ? '来源图片' : '来源视频'}</figcaption></figure>;
    })}</div>}
    <div className={styles.metrics}><span><Heart size={12}/>{number(post.likes)}</span><span><Repeat2 size={12}/>{number(post.retweets)}</span><span><MessageCircle size={12}/>{number(post.replies)}</span><span><Eye size={12}/>{number(post.views)}</span></div>
  </article>;
}
