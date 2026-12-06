import { TwitterApi } from 'twitter-api-v2';
import { z } from 'zod';
import { DomainError, type FeedQuery, type Post, type ReadAdapter, type WriteAdapter } from '@x-pulse/core';

const count = z.number().int().nonnegative().safe();
const tweetSchema = z.object({
  id: z.string().min(1), text: z.string(),
  author: z.object({ userName: z.string().min(1), name: z.string() }),
  likeCount: count, retweetCount: count, replyCount: count,
  viewCount: count.nullish().transform(value => value ?? 0),
  lang: z.string().nullish().transform(value => value ?? 'und'),
  createdAt: z.string().refine(value => Number.isFinite(Date.parse(value))),
  isReply: z.boolean().optional().default(false),
  isRetweet: z.boolean().optional().default(false),
  extendedEntities: z.object({ media: z.array(z.object({ media_url_https: z.string().url() })).optional() }).optional(),
});
const searchResponse = z.object({ tweets: z.array(tweetSchema).max(20) });
const trendsResponse = z.object({
  trends: z.array(z.object({ trend: z.object({ name: z.string(), target: z.object({ query: z.string() }) }) })).max(15),
});

function positivePrice(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Live adapter prices must be positive integer microdollars');
  return value;
}

export class TwitterApiIoReader implements ReadAdapter {
  readonly mode = 'live' as const;
  readonly maxReadCostMicros: number;
  readonly trendsCostMicros: number;
  private readonly fetcher: typeof fetch;
  private readonly now: () => Date;

  constructor(private readonly options: {
    apiKey: string;
    readPageCostMicros: number;
    trendsRequestCostMicros: number;
    fetcher?: typeof fetch;
    now?: () => Date;
  }) {
    if (!options.apiKey.trim()) throw new Error('TwitterAPI.io key is required');
    this.maxReadCostMicros = positivePrice(options.readPageCostMicros);
    this.trendsCostMicros = positivePrice(options.trendsRequestCostMicros);
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  async search(query: FeedQuery): Promise<{ posts: Post[]; costMicros: number }> {
    if (query.source === 'global' && query.woeid !== 1) {
      throw new DomainError('REGIONAL_FEED_UNSUPPORTED', 422, '当前热门候选搜索仅支持全球范围；地区趋势可通过趋势接口查询。');
    }
    const since = Math.floor((this.now().getTime() - query.windowHours * 3_600_000) / 1000);
    const terms = [
      query.q?.trim() ? `(${query.q.trim()})` : '',
      `min_faves:${query.minLikes}`,
      `since_time:${since}`,
      query.lang ? `lang:${query.lang.toLowerCase()}` : '',
      query.excludeReplies ? '-filter:replies' : '',
      query.excludeRetweets ? '-filter:retweets' : '',
    ].filter(Boolean).join(' ');
    const url = new URL('https://api.twitterapi.io/twitter/tweet/advanced_search');
    url.search = new URLSearchParams({ query: terms, queryType: 'Top', cursor: '' }).toString();
    const raw = await this.request(url);
    const result = searchResponse.safeParse(raw);
    if (!result.success) throw new DomainError('UPSTREAM_RESPONSE_INVALID', 502, '读取服务返回的数据格式无效。');
    return {
      posts: result.data.tweets.map(post => ({
        id: post.id, text: post.text, authorHandle: post.author.userName, authorName: post.author.name,
        lang: post.lang, likes: post.likeCount, retweets: post.retweetCount, replies: post.replyCount,
        views: post.viewCount, createdAt: new Date(post.createdAt).toISOString(),
        url: `https://x.com/${encodeURIComponent(post.author.userName)}/status/${encodeURIComponent(post.id)}`,
        mediaUrls: post.extendedEntities?.media?.map(media => media.media_url_https) ?? [],
        isReply: post.isReply, isRetweet: post.isRetweet,
      })),
      // A fixed page estimate also covers the provider's minimum request charge.
      costMicros: this.maxReadCostMicros,
    };
  }

  async trends(woeid: number) {
    const url = new URL('https://api.twitterapi.io/twitter/trends');
    url.search = new URLSearchParams({ woeid: String(woeid), count: '15' }).toString();
    const raw = await this.request(url);
    const result = trendsResponse.safeParse(raw);
    if (!result.success) throw new DomainError('UPSTREAM_RESPONSE_INVALID', 502, '趋势服务返回的数据格式无效。');
    return {
      trends: result.data.trends.map(({ trend }) => ({ name: trend.name, query: trend.target.query })),
      costMicros: this.trendsCostMicros,
    };
  }

  private async request(url: URL): Promise<unknown> {
    try {
      const response = await this.fetcher(url, {
        headers: { 'X-API-Key': this.options.apiKey },
        signal: AbortSignal.timeout(3000),
        redirect: 'error',
      });
      if (!response.ok) throw new DomainError('UPSTREAM_UNAVAILABLE', 502, `读取服务暂时不可用（HTTP ${response.status}）。`);
      return await response.json();
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new DomainError('UPSTREAM_UNAVAILABLE', 502, '读取服务超时或暂时不可用。');
    }
  }
}

export interface TweetClient {
  tweet(input: { text: string; reply?: { in_reply_to_tweet_id: string } }): Promise<{ data: { id: string } }>;
}

export class XOfficialWriter implements WriteAdapter {
  readonly mode = 'live' as const;
  readonly textCostMicros: number;
  readonly urlCostMicros: number;
  private readonly client: TweetClient;

  constructor(options: {
    appKey: string; appSecret: string; accessToken: string; accessSecret: string;
    textCostMicros: number; urlCostMicros: number; client?: TweetClient;
  }) {
    this.textCostMicros = positivePrice(options.textCostMicros);
    this.urlCostMicros = positivePrice(options.urlCostMicros);
    if (![options.appKey, options.appSecret, options.accessToken, options.accessSecret].every(value => value.trim())) {
      throw new Error('All four X OAuth 1.0a credentials are required');
    }
    if (options.client) {
      this.client = options.client;
    } else {
      const api = new TwitterApi({
        appKey: options.appKey, appSecret: options.appSecret,
        accessToken: options.accessToken, accessSecret: options.accessSecret,
      }).v2;
      this.client = { tweet: input => api.post('tweets', input, { timeout: 10_000 }) };
    }
  }

  async publish(content: string, replyToId?: string): Promise<{ id: string }> {
    try {
      const response = await this.client.tweet({
        text: content,
        ...(replyToId ? { reply: { in_reply_to_tweet_id: replyToId } } : {}),
      });
      if (!response.data.id) throw new Error('Missing post ID');
      return { id: response.data.id };
    } catch {
      // A lost response may follow a successful write. The domain retains an
      // uncertain task and reservation rather than retrying a paid write.
      throw new DomainError('PUBLISH_OUTCOME_UNKNOWN', 502, '发布结果未确认，请核对账号记录后再处理。');
    }
  }
}
