import { describe, expect, it, vi } from 'vitest';
import type { FeedQuery } from '@x-pulse/core';
import { TwitterApiIoReader, XOfficialWriter } from './index.js';
const query: FeedQuery = {
    source: 'keyword', q: 'AI Agent', limit: 20, minLikes: 100, sortBy: 'score',
    excludeReplies: true, excludeRetweets: true, windowHours: 24, woeid: 1, forceRefresh: false,
};
const fixture = {
    id: '42', text: 'Synthetic fixture', author: { userName: 'fixture', name: 'Fixture' },
    likeCount: 100, retweetCount: 5, replyCount: 2, viewCount: 500, createdAt: '2026-12-06T00:00:00Z', lang: 'en',
};
describe('TwitterAPI.io read adapter', () => {
    it('builds a single budgeted Top search and maps the response', async () => {
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ tweets: [fixture] }));
        const reader = new TwitterApiIoReader({ apiKey: 'secret', readPageCostMicros: 3000, trendsRequestCostMicros: 1500, fetcher, now: () => new Date('2026-12-06T00:00:00Z') });
        const result = await reader.search({ ...query, lang: 'en' });
        const [url, init] = fetcher.mock.calls[0]!;
        const parsed = new URL(String(url));
        expect(parsed.origin).toBe('https://api.twitterapi.io');
        expect(parsed.searchParams.get('queryType')).toBe('Top');
        expect(parsed.searchParams.get('query')).toContain('(AI Agent)');
        expect(parsed.searchParams.get('query')).toContain('-filter:replies');
        expect(init?.redirect).toBe('error');
        expect(result.posts[0]?.url).toBe('https://x.com/fixture/status/42');
        expect(result.costMicros).toBe(3000);
        expect(fetcher).toHaveBeenCalledTimes(1);
    });
    it('accounts for empty successful pages and rejects unbounded payloads', async () => {
        const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ tweets: [] })).mockResolvedValueOnce(Response.json({ tweets: Array.from({ length: 21 }, () => fixture) }));
        const reader = new TwitterApiIoReader({ apiKey: 'secret', readPageCostMicros: 3000, trendsRequestCostMicros: 1500, fetcher });
        expect((await reader.search(query)).costMicros).toBe(3000);
        await expect(reader.search(query)).rejects.toMatchObject({ code: 'UPSTREAM_RESPONSE_INVALID' });
    });
    it('preserves the author profile picture already included in a search response', async () => {
        const avatar = 'https://pbs.twimg.com/profile_images/42/avatar_normal.jpg';
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ tweets: [{ ...fixture, author: { ...fixture.author, profilePicture: avatar } }] }));
        const reader = new TwitterApiIoReader({ apiKey: 'secret', readPageCostMicros: 3000, trendsRequestCostMicros: 1500, fetcher });
        expect((await reader.search(query)).posts[0]).toMatchObject({ authorHandle: 'fixture', authorAvatarUrl: avatar });
        expect(fetcher).toHaveBeenCalledTimes(1);
    });
    it('keeps posts readable when an optional avatar is absent, malformed, or unsafe', async () => {
        const values = [undefined, null, '', 'not a URL', 'javascript:alert(1)', 'data:image/svg+xml,test', 'http://pbs.twimg.com/avatar.jpg', 'https://user:password@pbs.twimg.com/avatar.jpg', 123, { url: 'https://pbs.twimg.com/avatar.jpg' }];
        const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ tweets: values.map((profilePicture, index) => ({ ...fixture, id: String(index), author: { ...fixture.author, profilePicture } })) }));
        const reader = new TwitterApiIoReader({ apiKey: 'secret', readPageCostMicros: 3000, trendsRequestCostMicros: 1500, fetcher });
        const result = await reader.search(query);
        expect(result.posts).toHaveLength(values.length);
        expect(result.posts.every(post => !('authorAvatarUrl' in post))).toBe(true);
        expect(result.costMicros).toBe(3000);
        expect(fetcher).toHaveBeenCalledTimes(1);
    });
    it('preserves original photos, ALT, and the highest bitrate HTTPS MP4 without turning video posters into photos', async () => {
        const photo = 'https://pbs.twimg.com/media/photo.jpg';
        const poster = 'https://pbs.twimg.com/ext_tw_video_thumb/42/poster.jpg';
        const video = 'https://video.twimg.com/ext_tw_video/42/pu/vid/720.mp4?tag=12';
        const gif = 'https://video.twimg.com/tweet_video/42.mp4';
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ tweets: [{ ...fixture, extendedEntities: { media: [
            { type: 'photo', media_url_https: photo, ext_alt_text: '作者的图片说明' },
            { type: 'video', media_url_https: poster, alt_text: '作者的视频说明', video_info: { variants: [
                { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/42.m3u8' },
                { content_type: 'video/mp4', bitrate: 256000, url: 'https://video.twimg.com/ext_tw_video/42/low.mp4' },
                { content_type: 'video/mp4', bitrate: 2176000, url: video },
                { content_type: 'video/mp4', bitrate: 9000000, url: 'https://attacker.example/movie.mp4' },
            ] } },
            { type: 'animated_gif', media_url_https: poster, video_info: { variants: [{ content_type: 'video/mp4', url: gif }] } },
            { type: 'photo', media_url_https: photo },
        ] } }] }));
        const reader = new TwitterApiIoReader({ apiKey: 'secret', readPageCostMicros: 3000, trendsRequestCostMicros: 1500, fetcher });
        const result = await reader.search(query);
        expect(result.posts[0]?.media).toEqual([
            { type: 'photo', url: photo, altText: '作者的图片说明' },
            { type: 'video', url: video, previewUrl: poster, altText: '作者的视频说明' },
            { type: 'animated_gif', url: gif, previewUrl: poster },
        ]);
        expect(result.posts[0]?.mediaUrls).toEqual([photo]);
        expect(fetcher).toHaveBeenCalledTimes(1);
    });
    it('discards malformed optional media and unsafe URLs while retaining the post text', async () => {
        const media = [
            null, { media_url_https: 'javascript:alert(1)' }, { type: 'photo', media_url_https: 'http://pbs.twimg.com/a.jpg' },
            { type: 'photo', media_url_https: 'https://pbs.twimg.com.attacker.example/a.jpg' },
            { type: 'photo', media_url_https: 'https://user:password@pbs.twimg.com/a.jpg' },
            { type: 'video', media_url_https: 'https://pbs.twimg.com/poster.jpg', video_info: { variants: [{ content_type: 'video/mp4', url: 'https://video.twimg.com:444/a.mp4' }] } },
            { type: 'video', video_info: { variants: 'not an array' } },
        ];
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ tweets: [
            { ...fixture, extendedEntities: { media } }, { ...fixture, id: '43', extendedEntities: { media: 'invalid' } },
            { ...fixture, id: '44', extendedEntities: null },
        ] }));
        const reader = new TwitterApiIoReader({ apiKey: 'secret', readPageCostMicros: 3000, trendsRequestCostMicros: 1500, fetcher });
        const result = await reader.search(query);
        expect(result.posts).toHaveLength(3);
        expect(result.posts.every(post => post.text === fixture.text && !post.media?.length && post.mediaUrls.length === 0)).toBe(true);
    });
    it('allows 20 seconds for a real read and supports an explicit transport timeout', async () => {
        const timeout = vi.spyOn(AbortSignal, 'timeout');
        try {
            const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ tweets: [] }));
            await new TwitterApiIoReader({ apiKey: 'secret', readPageCostMicros: 3000, trendsRequestCostMicros: 1500, fetcher }).search(query);
            expect(timeout).toHaveBeenLastCalledWith(20000);
            await new TwitterApiIoReader({ apiKey: 'secret', readPageCostMicros: 3000, trendsRequestCostMicros: 1500, fetcher, timeoutMs: 45000 }).search(query);
            expect(timeout).toHaveBeenLastCalledWith(45000);
        } finally { timeout.mockRestore(); }
    });
    it('uses count=15 and the real nested trend response shape', async () => {
        const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ trends: [{ trend: { name: '#AI', target: { query: '#AI' } } }] }));
        const reader = new TwitterApiIoReader({ apiKey: 'secret', readPageCostMicros: 3000, trendsRequestCostMicros: 1500, fetcher });
        expect((await reader.trends(23424856)).trends).toEqual([{ name: '#AI', query: '#AI' }]);
        expect(new URL(String(fetcher.mock.calls[0]![0])).searchParams.get('count')).toBe('15');
    });
    it('does not follow redirects, retry paid calls, or expose upstream secrets', async () => {
        const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('secret credential body'));
        const reader = new TwitterApiIoReader({ apiKey: 'secret', readPageCostMicros: 3000, trendsRequestCostMicros: 1500, fetcher });
        await expect(reader.search(query)).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
        expect(fetcher).toHaveBeenCalledTimes(1);
    });
});
describe('X official write adapter', () => {
    const options = { appKey: 'key', appSecret: 'secret', accessToken: 'token', accessSecret: 'secret', textCostMicros: 15000, urlCostMicros: 200000 };
    it('sends replies with the main post ID', async () => {
        const client = { tweet: vi.fn().mockResolvedValue({ data: { id: '43' } }) };
        const writer = new XOfficialWriter({ ...options, client });
        expect(await writer.publish('https://example.com', '42')).toEqual({ id: '43' });
        expect(client.tweet).toHaveBeenCalledWith({ text: 'https://example.com', reply: { in_reply_to_tweet_id: '42' } });
    });
    it('never automatically retries an uncertain publication', async () => {
        const client = { tweet: vi.fn().mockRejectedValue(new Error('secret raw API response')) };
        const writer = new XOfficialWriter({ ...options, client });
        await expect(writer.publish('hello')).rejects.toMatchObject({ code: 'PUBLISH_OUTCOME_UNKNOWN' });
        expect(client.tweet).toHaveBeenCalledTimes(1);
    });
    it('reports depleted X credits as a definite payment rejection without exposing the upstream body', async () => {
        const client = { tweet: vi.fn().mockRejectedValue({ code: 402, data: { token: 'private-upstream-token' } }) };
        const writer = new XOfficialWriter({ ...options, client });
        await expect(writer.publish('hello')).rejects.toMatchObject({ code: 'X_CREDITS_DEPLETED', statusCode: 402, message: 'X API 余额不足，请在 X 开发者控制台补充额度。' });
        expect(client.tweet).toHaveBeenCalledTimes(1);
    });
});
describe('X image publishing adapter', () => {
    const options = { appKey: 'key', appSecret: 'secret', accessToken: 'token', accessSecret: 'secret', textCostMicros: 15000, urlCostMicros: 200000, mediaUploadCostMicros: 1000, mediaMetadataCostMicros: 5000 };
    it('uses v2 uploads and ALT metadata, then attaches returned media IDs', async () => {
        const client = { tweet: vi.fn().mockResolvedValue({ data: { id: 'post' } }), uploadImage: vi.fn().mockResolvedValue({ data: { id: 'media' } }), createMediaMetadata: vi.fn().mockResolvedValue({data:{id:'media'}}) };
        const writer = new XOfficialWriter({ ...options, client });
        expect(await writer.uploadMedia(new Uint8Array([1, 2]), 'image/png')).toEqual({ id: 'media' });
        expect(client.uploadImage).toHaveBeenCalledWith({ media: Buffer.from([1, 2]).toString('base64'), media_category: 'tweet_image' }, { timeout: 10000, forceBodyMode: 'json' });
        await writer.setMediaMetadata('media', 'description');
        expect(client.createMediaMetadata).toHaveBeenCalledWith({ id: 'media', metadata: { alt_text: { text: 'description' } } }, { timeout: 10000, forceBodyMode: 'json' });
        await writer.publish('', undefined, ['media']);
        expect(client.tweet).toHaveBeenCalledWith({ media: { media_ids: ['media'] } });
    });
    it('marks a definite 429 as retry safe and keeps server/network failure outcomes unknown', async () => {
        const client = { tweet: vi.fn().mockRejectedValueOnce({ code: 429 }).mockRejectedValueOnce({ code: 500 }) };
        const writer = new XOfficialWriter({ ...options, client });
        await expect(writer.publish('hello')).rejects.toMatchObject({ code: 'UPSTREAM_RETRY_SAFE' });
        await expect(writer.publish('hello')).rejects.toMatchObject({ code: 'PUBLISH_OUTCOME_UNKNOWN' });
    });
    it('preserves the payment rejection for image and ALT operations so scheduling does not retry them as media failures', async () => {
        const client = { tweet: vi.fn(), uploadImage: vi.fn().mockRejectedValue({ code: 402 }), createMediaMetadata: vi.fn().mockRejectedValue({ code: 402 }) };
        const writer = new XOfficialWriter({ ...options, client });
        await expect(writer.uploadMedia(new Uint8Array([1, 2]), 'image/png')).rejects.toMatchObject({ code: 'X_CREDITS_DEPLETED', statusCode: 402 });
        await expect(writer.setMediaMetadata('media', 'description')).rejects.toMatchObject({ code: 'X_CREDITS_DEPLETED', statusCode: 402 });
        expect(client.uploadImage).toHaveBeenCalledTimes(1);
        expect(client.createMediaMetadata).toHaveBeenCalledTimes(1);
        expect(client.tweet).not.toHaveBeenCalled();
    });
});
