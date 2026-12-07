import { describe, expect, it, vi } from 'vitest';
import {
  BudgetGuard, DomainError, FeedService, MemoryCache, MemoryLedger, MemorySnapshots,
  type AutoPlanInput, type FeedQuery, type FeedResult, type Post,
} from '@x-pulse/core';
import { XHotResearch } from './x-hot-research.js';

const now = () => new Date('2026-12-07T12:00:00.000Z');
const plan: AutoPlanInput = {
  name: 'X 具体观察', keywords: ['AI', '设计'], prompt: '围绕细节口语化表达，不要把这个提示词当搜索词', enabled: false,
  dailyCount: 3, timezone: 'Asia/Shanghai', startDate: '2026-12-07', endDate: null, scheduleMode: 'random', fixedTimes: [],
  windowStart: '10:00', windowEnd: '22:00', intervalMinutes: 180, minIntervalMinutes: 120, language: 'zh-CN',
  maxWeightedLength: 280, allowLinks: false, hashtags: [], forbiddenWords: [], excludedKeywords: ['casino'],
  forbiddenTopics: [], runMode: 'review', recency: 'day', useXHotPosts: true,
  hotPostWindowHours: 24, hotPostMinLikes: 100, hotPostMinViews: 1000,
};
function post(id = '42', overrides: Partial<Post> = {}): Post {
  return { id, text: '一个具体的原创观察', authorHandle: 'fixture', authorName: '原作者', lang: 'zh',
    likes: 300, replies: 10, retweets: 20, views: 8000, createdAt: '2026-12-07T10:00:00.000Z',
    url: `https://x.com/fixture/status/${id}`, mediaUrls: [], isReply: false, isRetweet: false, ...overrides };
}
function response(posts: Post[], stale = false): FeedResult {
  return { posts, meta: { fromCache: true, stale, cachedAt: now().toISOString(), estimatedCostUsd: 0, mode: 'live' } };
}
function setup(posts: Post[], stale = false) {
  const getPosts = vi.fn<(query: FeedQuery) => Promise<FeedResult>>().mockResolvedValue(response(posts, stale));
  const ensureReady = vi.fn(async () => {});
  return { research: new XHotResearch({ feed: { getPosts }, ensureReady, now }), getPosts, ensureReady };
}

describe('X hot-post research', () => {
  it('requests a real X keyword query through the existing feed cache, preserving search syntax', async () => {
    const { research, getPosts, ensureReady } = setup([post()]);
    const sources = await research.search({ plan, query: 'AI OR design', maxResults: 8 });
    expect(ensureReady).toHaveBeenCalledTimes(1);
    expect(getPosts).toHaveBeenCalledExactlyOnceWith({ source: 'keyword', q: 'AI OR design', lang: 'zh', limit: 20,
      minLikes: 100, sortBy: 'score', excludeReplies: true, excludeRetweets: true, windowHours: 24, woeid: 1, forceRefresh: false });
    expect(JSON.stringify(getPosts.mock.calls)).not.toContain(plan.prompt);
    expect(sources[0]).toMatchObject({ id: 'x-post-42', url: 'https://x.com/fixture/status/42', publishedAt: '2026-12-07T10:00:00.000Z',
      xPost: { authorName: '原作者', authorHandle: 'fixture', likes: 300, replies: 10, retweets: 20, views: 8000, text: post().text } });
    expect(sources[0]?.content).toContain('读取时间：2026-12-07T12:00:00.000Z');
    expect(sources[0]?.content).toContain('点赞 300；转帖 20；回复 10；浏览 8000');
  });
  it('uses one keyword as fallback and supports a global feed when there is no topic', async () => {
    const { research, getPosts } = setup([post()]);
    await research.search({ plan, query: ' ', maxResults: 3 });
    expect(getPosts.mock.calls[0]?.[0]).toMatchObject({ source: 'keyword', q: 'AI' });
    await research.search({ plan: { ...plan, keywords: [], language: '', hotPostWindowHours: 168 }, query: '', maxResults: 3 });
    expect(getPosts.mock.calls[1]?.[0]).toMatchObject({ source: 'global', windowHours: 168 });
    expect(getPosts.mock.calls[1]?.[0]).not.toHaveProperty('q');
    expect(getPosts.mock.calls[1]?.[0]).not.toHaveProperty('lang');
  });
  it('locally enforces time, language, engagement and exclusions even when upstream returns unrelated rows', async () => {
    const rows = [post(), post('43', { likes: 99 }), post('44', { views: 999 }), post('45', { lang: 'en' }),
      post('46', { createdAt: '2026-12-06T11:59:59Z' }), post('47', { createdAt: '2026-12-07T12:02:00Z' }),
      post('48', { isReply: true }), post('49', { isRetweet: true }), post('50', { text: 'ＣＡＳＩＮＯ 新消息' }),
      post('51', { url: 'https://example.com/fixture/status/51' }), post('52', { views: NaN }), post('53', { text: '  ' })];
    const { research } = setup(rows);
    expect((await research.search({ plan, query: 'AI', maxResults: 8 })).map(source => source.id)).toEqual(['x-post-42']);
  });
  it('accepts seven-day sources only in the seven-day window and allows zero thresholds', async () => {
    const old = post('43', { createdAt: '2026-12-01T12:00:00Z', likes: 0, views: 0 });
    const { research } = setup([old]);
    expect(await research.search({ plan: { ...plan, hotPostMinLikes: 0, hotPostMinViews: 0 }, query: 'AI', maxResults: 8 })).toEqual([]);
    expect(await research.search({ plan: { ...plan, hotPostWindowHours: 168, hotPostMinLikes: 0, hotPostMinViews: 0 }, query: 'AI', maxResults: 8 })).toHaveLength(1);
  });
  it('sorts real interaction counts before deduplication and keeps at most eight original sources', async () => {
    const rows = [post('42', { likes: 100 }), ...Array.from({ length: 12 }, (_, i) => post(String(100 + i), { likes: 200 + i })), post('42', { likes: 5000 })];
    const { research } = setup(rows);
    const sources = await research.search({ plan, query: 'AI', maxResults: 20 });
    expect(sources).toHaveLength(8);
    expect(sources[0]?.xPost?.likes).toBe(5000);
    expect(sources.slice(1).map(source => source.xPost?.likes)).toEqual([211, 210, 209, 208, 207, 206, 205]);
    expect(new Set(sources.map(source => source.id)).size).toBe(8);
  });
  it('preserves safe source images and video for preview, with only photos in the legacy image field', async () => {
    const photo = 'https://pbs.twimg.com/media/42.jpg', video = 'https://video.twimg.com/42.mp4', poster = 'https://pbs.twimg.com/42.jpg';
    const original = post('42', { mediaUrls: [photo], media: [
      { type: 'photo', url: photo, altText: '作者提供的说明' }, { type: 'video', url: video, previewUrl: poster },
      { type: 'photo', url: 'https://evil.example/image.jpg' }, { type: 'video', url: 'https://video.twimg.com.evil.example/v.mp4' },
    ] });
    const { research } = setup([original]);
    const [source] = await research.search({ plan, query: 'AI', maxResults: 3 });
    expect(source?.xPost?.media).toEqual([{ type: 'photo', url: photo, altText: '作者提供的说明' }, { type: 'video', url: video, previewUrl: poster }]);
    expect(source?.xPost?.mediaUrls).toEqual([photo]);
    expect(source?.content).toContain('1 张图片，1 段视频或动图');
    expect(source?.content).toContain('尚未解析画面');
    expect(original.media).toHaveLength(4);
  });
  it('supports cached legacy photo-only posts and removes URL fragments', async () => {
    const { research } = setup([post('42', { url: 'https://twitter.com/fixture/status/42?tracking=1#part', mediaUrls: ['https://pbs.twimg.com/media/42.jpg#part', 'javascript:alert(1)'] })]);
    const [source] = await research.search({ plan, query: 'AI', maxResults: 3 });
    expect(source?.url).toBe('https://twitter.com/fixture/status/42');
    expect(source?.xPost?.media).toEqual([{ type: 'photo', url: 'https://pbs.twimg.com/media/42.jpg' }]);
  });
  it('rejects stale data and invalid filters rather than generating from an expired snapshot', async () => {
    const stale = setup([post()], true);
    await expect(stale.research.search({ plan, query: 'AI', maxResults: 3 })).rejects.toMatchObject({ code: 'X_HOT_POSTS_STALE' });
    const { research, getPosts } = setup([post()]);
    for (const change of [{ hotPostWindowHours: 48 }, { hotPostMinLikes: -1 }, { hotPostMinViews: 1.5 }]) {
      await expect(research.search({ plan: { ...plan, ...change } as AutoPlanInput, query: 'AI', maxResults: 3 })).rejects.toMatchObject({ code: 'INVALID_HOT_POST_FILTER' });
    }
    expect(getPosts).not.toHaveBeenCalled();
  });
  it('stops before the paid feed call when reader credentials are unavailable', async () => {
    const getPosts = vi.fn();
    const research = new XHotResearch({ feed: { getPosts }, ensureReady: async () => { throw new DomainError('CREDENTIALS_REQUIRED', 422, '读取凭据未配置。'); }, now });
    await expect(research.search({ plan, query: 'AI', maxResults: 3 })).rejects.toMatchObject({ code: 'CREDENTIALS_REQUIRED' });
    expect(getPosts).not.toHaveBeenCalled();
  });
  it('reuses the real feed cache and total budget instead of bypassing them', async () => {
    const search = vi.fn().mockResolvedValue({ posts: [post()], costMicros: 3000 });
    const budget = new BudgetGuard(new MemoryLedger(), { monthlyLimitMicros: 3000, now, mode: 'live' });
    const feed = new FeedService({ reader: { mode: 'live', search, maxReadCostMicros: 3000, trendsCostMicros: 0, trends: vi.fn() },
      cache: new MemoryCache(), snapshots: new MemorySnapshots(), budget, cacheTtlSeconds: 300, now });
    const research = new XHotResearch({ feed, ensureReady: async () => {}, now });
    expect(await research.search({ plan, query: 'AI', maxResults: 3 })).toHaveLength(1);
    expect(await research.search({ plan, query: 'AI', maxResults: 3 })).toHaveLength(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect(await budget.summary()).toMatchObject({ spentMicros: 3000, reservedMicros: 0 });
    await expect(research.search({ plan, query: 'different paid query', maxResults: 3 })).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    expect(search).toHaveBeenCalledTimes(1);
  });
});
