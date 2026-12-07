import {
  DomainError, hotScore, type AutoPlanInput, type FeedQuery, type FeedService,
  type Post, type PostMedia, type ResearchSource,
} from '@x-pulse/core';

function normalized(value: string): string { return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ''); }
function sourceUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(url.hostname)
      || !/^\/[A-Za-z0-9_]{1,30}\/status\/\d+$/.test(url.pathname)) return null;
    url.search = ''; url.hash = ''; return url.href;
  } catch { return null; }
}
function mediaUrl(value: unknown, video: boolean): string | null {
  if (typeof value !== 'string' || value.length > 4000) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hostname !== (video ? 'video.twimg.com' : 'pbs.twimg.com')) return null;
    url.hash = ''; return url.href;
  } catch { return null; }
}
function mediaFor(post: Post): PostMedia[] {
  const candidates: PostMedia[] = post.media?.length ? post.media : post.mediaUrls.map(url => ({ type: 'photo', url }));
  const seen = new Set<string>();
  return candidates.slice(0, 8).flatMap(item => {
    if (!['photo', 'video', 'animated_gif'].includes(item.type)) return [];
    const url = mediaUrl(item.url, item.type !== 'photo');
    if (!url || seen.has(url)) return [];
    seen.add(url);
    const previewUrl = mediaUrl(item.previewUrl, false);
    return [{ type: item.type, url, ...(previewUrl ? { previewUrl } : {}), ...(item.altText ? { altText: item.altText.slice(0, 1000) } : {}) }];
  });
}

/** Uses FeedService so live X reads retain the existing cache and total-budget guard. */
export class XHotResearch {
  constructor(private readonly options: {
    feed: Pick<FeedService, 'getPosts'>;
    ensureReady: () => Promise<void>;
    now?: () => Date;
  }) {}
  async ensureReady(): Promise<void> { await this.options.ensureReady(); }
  async search(input: { plan: AutoPlanInput; query: string; maxResults: number }): Promise<ResearchSource[]> {
    await this.ensureReady();
    const { plan } = input;
    const windowHours = plan.hotPostWindowHours ?? 24;
    if (![24, 168].includes(windowHours)) throw new DomainError('INVALID_HOT_POST_FILTER', 422, '热帖时间范围必须为近 24 小时或近 7 天。');
    const minLikes = plan.hotPostMinLikes ?? 100, minViews = plan.hotPostMinViews ?? 1000;
    if (![minLikes, minViews].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000)) throw new DomainError('INVALID_HOT_POST_FILTER', 422, '热帖互动筛选需要为非负整数。');
    // The model supplies a concrete search query. A free-form writing prompt is
    // never forwarded as an AND expression; a single keyword is a safe fallback.
    const query = (input.query.trim() || plan.keywords[0]?.trim() || '').slice(0, 500);
    const language = /^[A-Za-z]{2}(?:[-_][A-Za-z0-9-]+)?$/.test(plan.language) ? plan.language.split(/[-_]/)[0]!.toLowerCase() : undefined;
    const feedQuery: FeedQuery = {
      source: query ? 'keyword' : 'global', ...(query ? { q: query } : {}),
      ...(language ? { lang: language } : {}), limit: 20, minLikes, sortBy: 'score',
      excludeReplies: true, excludeRetweets: true, windowHours, woeid: 1, forceRefresh: false,
    };
    const result = await this.options.feed.getPosts(feedQuery);
    if (result.meta.stale) throw new DomainError('X_HOT_POSTS_STALE', 503, 'X 热帖当前只能读取过期快照，请稍后重新生成。');
    const now = (this.options.now?.() ?? new Date()).getTime(), oldest = now - windowHours * 3600000;
    const excluded = plan.excludedKeywords.map(normalized).filter(Boolean);
    const seen = new Set<string>();
    const posts = [...result.posts].sort((a, b) => hotScore(b) - hotScore(a) || b.views - a.views || b.createdAt.localeCompare(a.createdAt)).filter(post => {
      const time = Date.parse(post.createdAt), url = sourceUrl(post.url);
      if (!url || seen.has(post.id) || !post.text.trim() || post.isReply || post.isRetweet || !Number.isFinite(time) || time < oldest || time > now + 60000
        || ![post.likes, post.views, post.replies, post.retweets].every(value => Number.isSafeInteger(value) && value >= 0)
        || post.likes < minLikes || post.views < minViews || language && post.lang.split(/[-_]/)[0]?.toLowerCase() !== language
        || excluded.some(word => normalized(post.text).includes(word))) return false;
      seen.add(post.id); return true;
    });
    return posts.slice(0, Math.max(1, Math.min(8, Math.floor(input.maxResults) || 1))).map(post => {
      const media = mediaFor(post);
      const selected: Post = {
        ...post, text: post.text.slice(0, 12000), url: sourceUrl(post.url)!, media,
        mediaUrls: media.filter(item => item.type === 'photo').map(item => item.url), hotScore: hotScore(post),
      };
      return {
        id: `x-post-${post.id}`, title: `${post.authorName || post.authorHandle} (@${post.authorHandle}) 的 X 原帖`,
        url: selected.url, publishedAt: new Date(post.createdAt).toISOString(), xPost: selected,
        content: [
          `X 原帖作者：${post.authorName} (@${post.authorHandle})`,
          `发布时间：${post.createdAt}`,
          `读取时间：${result.meta.cachedAt}；点赞 ${post.likes}；转帖 ${post.retweets}；回复 ${post.replies}；浏览 ${post.views}。`,
          '这些互动量来自读取时的原帖数据，不代表全站排名。',
          `原帖正文：\n${selected.text}`,
          media.length ? `附带媒体：${media.filter(item => item.type === 'photo').length} 张图片，${media.filter(item => item.type !== 'photo').length} 段视频或动图。媒体仅供预览，尚未解析画面；不要根据 URL 猜测画面内容。` : '原帖没有可读取的媒体。',
        ].join('\n'),
      };
    });
  }
}
