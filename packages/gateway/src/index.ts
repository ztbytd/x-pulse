import { TwitterApi } from 'twitter-api-v2';
export { ManagedReadAdapter, ManagedWriteAdapter, ManagedConnectionTester } from './managed.js';
import { z } from 'zod';
import { DomainError, type FeedQuery, type Post, type PostMedia, type ReadAdapter, type WriteAdapter } from '@x-pulse/core';
export * from './managed.js';
export * from './x-oauth2.js';
export * from './automation.js';
export * from './x-hot-research.js';
const count = z.number().int().nonnegative().safe();
function safeAvatarUrl(value: unknown): string | undefined {
    if (typeof value !== 'string' || !value.trim() || value.length > 4000) return undefined;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
    } catch { return undefined; }
}
const tweetSchema = z.object({
    id: z.string().min(1), text: z.string(),
    author: z.object({ userName: z.string().min(1), name: z.string(), profilePicture: z.unknown().transform(safeAvatarUrl).optional() }),
    likeCount: count, retweetCount: count, replyCount: count,
    viewCount: count.nullish().transform(value => value ?? 0),
    lang: z.string().nullish().transform(value => value ?? 'und'),
    createdAt: z.string().refine(value => Number.isFinite(Date.parse(value))),
    isReply: z.boolean().optional().default(false),
    isRetweet: z.boolean().optional().default(false),
    extendedEntities: z.unknown().optional(),
});
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
function xMediaUrl(value: unknown, kind: 'photo' | 'video'): string | undefined {
    if (typeof value !== 'string' || value.length > 4000) return undefined;
    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hostname !== (kind === 'photo' ? 'pbs.twimg.com' : 'video.twimg.com')) return undefined;
        url.hash = '';
        return url.href;
    } catch { return undefined; }
}
function tweetMedia(value: unknown): PostMedia[] {
    const media = object(value).media;
    if (!Array.isArray(media)) return [];
    const seen = new Set<string>();
    return media.slice(0, 8).flatMap(value => {
        const item = object(value), type = item.type ?? 'photo';
        const poster = xMediaUrl(item.media_url_https, 'photo');
        const alt = typeof item.ext_alt_text === 'string' ? item.ext_alt_text.slice(0, 1000) : typeof item.alt_text === 'string' ? item.alt_text.slice(0, 1000) : undefined;
        let result: PostMedia | undefined;
        if (type === 'photo' && poster) result = { type: 'photo', url: poster, ...(alt ? { altText: alt } : {}) };
        if (type === 'video' || type === 'animated_gif') {
            const info = object(item.video_info);
            const variants = Array.isArray(info.variants) ? info.variants : [];
            const videos = variants.map(object).filter(variant => variant.content_type === 'video/mp4' && xMediaUrl(variant.url, 'video'))
                .sort((a, b) => (typeof b.bitrate === 'number' && Number.isFinite(b.bitrate) ? b.bitrate : 0) - (typeof a.bitrate === 'number' && Number.isFinite(a.bitrate) ? a.bitrate : 0));
            const url = xMediaUrl(videos[0]?.url, 'video');
            if (url) result = { type, url, ...(poster ? { previewUrl: poster } : {}), ...(alt ? { altText: alt } : {}) };
        }
        if (!result || seen.has(result.url)) return [];
        seen.add(result.url); return [result];
    });
}
const searchResponse = z.object({ tweets: z.array(tweetSchema).max(20) });
const trendsResponse = z.object({
    trends: z.array(z.object({ trend: z.object({ name: z.string(), target: z.object({ query: z.string() }) }) })).max(15),
});
function positivePrice(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0)
        throw new Error('Live adapter prices must be positive integer microdollars');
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
        timeoutMs?: number;
    }) {
        if (!options.apiKey.trim())
            throw new Error('TwitterAPI.io key is required');
        this.maxReadCostMicros = positivePrice(options.readPageCostMicros);
        this.trendsCostMicros = positivePrice(options.trendsRequestCostMicros);
        this.fetcher = options.fetcher ?? fetch;
        this.now = options.now ?? (() => new Date());
    }
    async search(query: FeedQuery): Promise<{
        posts: Post[];
        costMicros: number;
    }> {
        if (query.source === 'global' && query.woeid !== 1) {
            throw new DomainError('REGIONAL_FEED_UNSUPPORTED', 422, '当前热门候选搜索仅支持全球范围；地区趋势可通过趋势接口查询。');
        }
        const since = Math.floor((this.now().getTime() - query.windowHours * 3600000) / 1000);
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
        if (!result.success)
            throw new DomainError('UPSTREAM_RESPONSE_INVALID', 502, '读取服务返回的数据格式无效。');
        return {
            posts: result.data.tweets.map(post => {
                const media = tweetMedia(post.extendedEntities);
                return {
                    id: post.id, text: post.text, authorHandle: post.author.userName, authorName: post.author.name,
                    ...(post.author.profilePicture ? { authorAvatarUrl: post.author.profilePicture } : {}),
                    lang: post.lang, likes: post.likeCount, retweets: post.retweetCount, replies: post.replyCount,
                    views: post.viewCount, createdAt: new Date(post.createdAt).toISOString(),
                    url: `https://x.com/${encodeURIComponent(post.author.userName)}/status/${encodeURIComponent(post.id)}`,
                    mediaUrls: media.filter(item => item.type === 'photo').map(item => item.url),
                    ...(media.length ? { media } : {}),
                    isReply: post.isReply, isRetweet: post.isRetweet,
                };
            }),
            // A fixed page estimate also covers the provider's minimum request charge.
            costMicros: this.maxReadCostMicros,
        };
    }
    async trends(woeid: number) {
        const url = new URL('https://api.twitterapi.io/twitter/trends');
        url.search = new URLSearchParams({ woeid: String(woeid), count: '15' }).toString();
        const raw = await this.request(url);
        const result = trendsResponse.safeParse(raw);
        if (!result.success)
            throw new DomainError('UPSTREAM_RESPONSE_INVALID', 502, '趋势服务返回的数据格式无效。');
        return {
            trends: result.data.trends.map(({ trend }) => ({ name: trend.name, query: trend.target.query })),
            costMicros: this.trendsCostMicros,
        };
    }
    private async request(url: URL): Promise<unknown> {
        try {
            const response = await this.fetcher(url, {
                headers: { 'X-API-Key': this.options.apiKey },
                signal: AbortSignal.timeout(this.options.timeoutMs ?? 20000),
                redirect: 'error',
            });
            if (!response.ok)
                throw new DomainError('UPSTREAM_UNAVAILABLE', 502, `读取服务暂时不可用（HTTP ${response.status}）。`);
            return await response.json();
        }
        catch (error) {
            if (error instanceof DomainError)
                throw error;
            throw new DomainError('UPSTREAM_UNAVAILABLE', 502, '读取服务超时或暂时不可用。');
        }
    }
}
export interface TweetClient {
    tweet(input: {
        text?: string;
        reply?: {
            in_reply_to_tweet_id: string;
        };
        media?: {
            media_ids: string[];
        };
    }): Promise<{
        data: {
            id: string;
        };
    }>;
    uploadImage?(body: {
        media: string;
        media_category: 'tweet_image';
    }, options: {
        timeout: number;
        forceBodyMode: 'json';
    }): Promise<{
        data: {
            id: string;
        };
    }>;
    createMediaMetadata?(body: {
        id: string;
        metadata: {
            alt_text: {
                text: string;
            };
        };
    }, options: {
        timeout: number;
        forceBodyMode: 'json';
    }): Promise<unknown>;
}
function rethrowXCreditsDepleted(error: unknown): void {
    if (typeof error === 'object' && error !== null && 'code' in error && Number(error.code) === 402)
        throw new DomainError('X_CREDITS_DEPLETED', 402, 'X API 余额不足，请在 X 开发者控制台补充额度。');
}

export class XOfficialWriter implements WriteAdapter {
    readonly mode = 'live' as const;
    readonly textCostMicros: number;
    readonly urlCostMicros: number;
    readonly mediaUploadCostMicros?: number;
    readonly mediaMetadataCostMicros?: number;
    private readonly client: TweetClient;
    constructor(options: {
        appKey?: string;
        appSecret?: string;
        accessToken?: string;
        accessSecret?: string;
        bearerToken?: string;
        textCostMicros: number;
        urlCostMicros: number;
        mediaUploadCostMicros?: number;
        mediaMetadataCostMicros?: number;
        client?: TweetClient;
        fetcher?: typeof fetch;
    }) {
        this.textCostMicros = positivePrice(options.textCostMicros);
        this.urlCostMicros = positivePrice(options.urlCostMicros);
        for (const value of [options.mediaUploadCostMicros, options.mediaMetadataCostMicros])
            if (value !== undefined && (!Number.isSafeInteger(value) || value < 0))
                throw new Error('Media prices must be nonnegative integer microdollars');
        this.mediaUploadCostMicros = options.mediaUploadCostMicros;
        this.mediaMetadataCostMicros = options.mediaMetadataCostMicros;
        if (options.bearerToken !== undefined ? !/^\S+$/.test(options.bearerToken) : ![options.appKey, options.appSecret, options.accessToken, options.accessSecret].every(value => value?.trim())) {
            throw new Error('A valid X OAuth 2.0 user token or all four OAuth 1.0a credentials are required');
        }
        if (options.client) {
            this.client = options.client;
        }
        else if (options.bearerToken) {
            const token = options.bearerToken;
            // OAuth 2.0 user tokens use the same v2 endpoints for posts, media and ALT.
            // Never retry an uncertain write or follow a redirect carrying a token.
            const post = async <T>(path: string, body: unknown): Promise<T> => {
                const response = await (options.fetcher ?? fetch)(`https://api.x.com/2/${path}`, {
                    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10_000),
                });
                if (!response.ok) throw { code: response.status };
                return response.json() as Promise<T>;
            };
            this.client = { tweet: input => post('tweets', input), uploadImage: body => post('media/upload', body), createMediaMetadata: body => post('media/metadata', body) };
        }
        else {
            const api = new TwitterApi({
                appKey: options.appKey!, appSecret: options.appSecret!,
                accessToken: options.accessToken!, accessSecret: options.accessSecret!,
            }).v2;
            this.client = { tweet: input => api.post('tweets', input, { timeout: 10000 }), uploadImage: (body, options) => api.post('media/upload', body, options), createMediaMetadata: (body, options) => api.post('media/metadata', body, options) };
        }
    }
    async uploadMedia(data: Uint8Array, mimeType: 'image/jpeg' | 'image/png' | 'image/webp'): Promise<{
        id: string;
    }> {
        try {
            if (!this.client.uploadImage)
                throw new Error('Upload client unavailable');
            const response = await this.client.uploadImage({ media: Buffer.from(data).toString('base64'), media_category: 'tweet_image' }, { timeout: 10000, forceBodyMode: 'json' });
            const id = response.data.id;
            if (!id)
                throw new Error('Missing media ID');
            return { id };
        }
        catch (error) {
            rethrowXCreditsDepleted(error);
            throw new DomainError('MEDIA_UPLOAD_FAILED', 502, '图片上传未确认，请稍后核对或重试。');
        }
    }
    async setMediaMetadata(id: string, alt: string): Promise<void> {
        try {
            if (!this.client.createMediaMetadata)
                throw new Error('Metadata client unavailable');
            const result=await this.client.createMediaMetadata({ id, metadata: { alt_text: { text: alt } } }, { timeout: 10000, forceBodyMode: 'json' });
            const parsed=z.object({data:z.object({id:z.string().min(1)})}).safeParse(result);
            if(!parsed.success||parsed.data.data.id!==id)throw new Error('Invalid metadata response');
        }
        catch (error) {
            rethrowXCreditsDepleted(error);
            throw new DomainError('MEDIA_UPLOAD_FAILED', 502, '图片替代文本未确认，请稍后重试。');
        }
    }
    async publish(content: string, replyToId?: string, mediaIds?: string[]): Promise<{
        id: string;
    }> {
        try {
            const response = await this.client.tweet({
                ...(content ? { text: content } : {}),
                ...(replyToId ? { reply: { in_reply_to_tweet_id: replyToId } } : {}),
                ...(mediaIds?.length ? { media: { media_ids: mediaIds } } : {}),
            });
            if (!response.data.id)
                throw new Error('Missing post ID');
            return { id: response.data.id };
        }
        catch (error) {
            rethrowXCreditsDepleted(error);
            const status = typeof error === 'object' && error !== null && 'code' in error ? Number(error.code) : undefined;
            if (status === 429)
                throw new DomainError('UPSTREAM_RETRY_SAFE', 429, '发布服务限流，本次请求已明确拒绝。');
            if (status && [400, 401, 403, 404, 422].includes(status))
                throw new DomainError('PUBLISH_REJECTED', 422, '发布服务拒绝了此请求，请检查正文、权限和媒体配置。');
            // A lost response may follow a successful write. The domain retains an
            // uncertain task and reservation rather than retrying a paid write.
            throw new DomainError('PUBLISH_OUTCOME_UNKNOWN', 502, '发布结果未确认，请核对账号记录后再处理。');
        }
    }
}
