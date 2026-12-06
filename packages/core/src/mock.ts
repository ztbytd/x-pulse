import { randomUUID } from 'node:crypto';
import type { FeedQuery, Post, ReadAdapter, WriteAdapter } from './types.js';

const subjects = ['AI Agent', 'Next.js', 'Open source', 'TypeScript', 'Design systems', '机器人', '数据可视化', '开发工具'];

/** Synthetic examples only. No upstream network requests or API charges. */
export class MockReadAdapter implements ReadAdapter {
  readonly mode = 'mock' as const;
  readonly maxReadCostMicros = 0;
  readonly trendsCostMicros = 0;
  private readonly now: () => Date;
  constructor(options: { now?: () => Date } = {}) { this.now = options.now ?? (() => new Date()); }

  async search(query: FeedQuery) {
    const now = this.now().getTime();
    const posts: Post[] = Array.from({ length: 40 }, (_, i) => {
      const subject = subjects[i % subjects.length]!;
      const lang = i % 3 === 0 ? 'zh' : i % 7 === 0 ? 'ja' : 'en';
      const number = i + 1;
      return {
        id: `mock-${number}`, text: lang === 'zh' ? `[模拟数据] ${subject}：第 ${number} 条产品实验记录，比较实现、成本与效果。` : `[Synthetic example] ${subject}: experiment ${number}, sharing implementation notes and results.`,
        authorHandle: `example_${number}`, authorName: `Example Author ${number}`, lang,
        likes: 800 + ((i * 1379) % 24000), retweets: (i * 163) % 3400,
        replies: (i * 79) % 1600, views: 24000 + ((i * 178213) % 4200000),
        createdAt: new Date(now - (i + 1) * 30 * 60_000).toISOString(),
        url: `https://example.com/mock/posts/${number}`, mediaUrls: [],
        isReply: i % 11 === 10, isRetweet: i % 13 === 12,
      };
    });
    const keyword = query.q?.trim().toLocaleLowerCase();
    return { posts: keyword ? posts.filter((post) => post.text.toLocaleLowerCase().includes(keyword)) : posts, costMicros: 0 };
  }

  async trends(_woeid: number) {
    return { trends: subjects.map((name) => ({ name, query: name })), costMicros: 0 };
  }
}

export class MockWriteAdapter implements WriteAdapter {
  readonly mode = 'mock' as const;
  readonly textCostMicros = 0;
  readonly urlCostMicros = 0;
  readonly mediaUploadCostMicros = 0;
  readonly mediaMetadataCostMicros = 0;
  async uploadMedia(_data: Uint8Array, _mimeType: 'image/jpeg'|'image/png'|'image/webp') { return { id: `mock-media-${randomUUID()}` }; }
  async setMediaMetadata(_id: string, _alt: string) {}
  async publish(_content: string, _replyToId?: string, _mediaIds?: string[]) { return { id: `mock-${randomUUID()}` }; }
}
