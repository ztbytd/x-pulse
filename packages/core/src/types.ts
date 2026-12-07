export type Mode = 'mock' | 'live';
export type UsageKind = 'read' | 'write' | 'trends';
export type UsageStatus = 'reserved' | 'charged' | 'released' | 'uncertain';

export interface PostMedia {
  type: 'photo' | 'video' | 'animated_gif';
  url: string;
  previewUrl?: string;
  altText?: string;
}

export interface Post {
  id: string;
  text: string;
  authorHandle: string;
  authorName: string;
  authorAvatarUrl?: string;
  lang: string;
  likes: number;
  retweets: number;
  replies: number;
  views: number;
  createdAt: string;
  url: string;
  mediaUrls: string[];
  media?: PostMedia[];
  isReply: boolean;
  isRetweet: boolean;
  hotScore?: number;
}

export interface FeedQuery {
  source: 'global' | 'keyword';
  q?: string;
  limit: 10 | 20;
  lang?: string;
  minLikes: number;
  sortBy: 'score' | 'likes' | 'views' | 'retweets';
  excludeReplies: boolean;
  excludeRetweets: boolean;
  windowHours: 24 | 168;
  woeid: number;
  forceRefresh: boolean;
}

export interface Snapshot { key: string; posts: Post[]; cachedAt: string }
export interface FeedResult {
  posts: Post[];
  meta: { fromCache: boolean; stale: boolean; cachedAt: string; estimatedCostUsd: number; mode: Mode; reason?: string };
}
export interface Trend { name: string; query: string }
export interface ReadAdapter {
  mode: Mode;
  ensureReady?(): Promise<void>;
  maxReadCostMicros: number;
  trendsCostMicros: number;
  search(query: FeedQuery): Promise<{ posts: Post[]; costMicros: number }>;
  trends(woeid: number): Promise<{ trends: Trend[]; costMicros: number }>;
}
export interface WriteAdapter {
  mode: Mode;
  textCostMicros: number;
  urlCostMicros: number;
  mediaUploadCostMicros?: number;
  mediaMetadataCostMicros?: number;
  ensureReady?(): Promise<void>;
  /** Pin credentials for one logical publication, including media and replies. */
  snapshot?(): Promise<WriteAdapter>;
  uploadMedia?(data: Uint8Array, mimeType: 'image/jpeg' | 'image/png' | 'image/webp'): Promise<{ id: string }>;
  setMediaMetadata?(id: string, alt: string): Promise<void>;
  publish(content: string, replyToId?: string, mediaIds?: string[]): Promise<{ id: string }>;
}

export interface UsageRecord {
  id: string;
  month: string;
  kind: UsageKind;
  provider: string;
  operationKey: string;
  reservedMicros: number;
  costMicros: number;
  status: UsageStatus;
  itemsCount: number;
  cacheHit: boolean;
  createdAt: string;
  httpStatus?: number;
}
export interface BudgetSummary {
  month: string;
  spentMicros: number;
  reservedMicros: number;
  readMicros: number;
  writeMicros: number;
  requests: number;
  cacheHits: number;
}
export interface Reservation {
  id: string;
  mode?: Mode;
  month: string;
  amountMicros: number;
  limitMicros: number;
  kind: UsageKind;
  provider: string;
  operationKey: string;
  createdAt: string;
}
export interface LedgerStore {
  reserve(input: Reservation): Promise<boolean>;
  settle(id: string, input: { status: 'charged' | 'released' | 'uncertain'; costMicros: number; itemsCount: number; httpStatus?: number; unusedMicros?: number }): Promise<void>;
  recordCacheHit(month: string, createdAt: string): Promise<void>;
  summary(month: string): Promise<BudgetSummary>;
  records(month: string): Promise<UsageRecord[]>;
}
export interface CacheStore {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  withLock<T>(key: string, fn: () => Promise<T>): Promise<T>;
}
export interface SnapshotStore {
  get(key: string): Promise<Snapshot | null>;
  save(snapshot: Snapshot): Promise<void>;
}

export type PublishStatus = 'publishing' | 'published' | 'failed' | 'uncertain' | 'partial';
export interface PublishInput {
  content: string;
  idempotencyKey: string;
  allowUrl: boolean;
  splitUrlToReply: boolean;
  mediaIds?: string[];
  mediaVersions?: number[];
}
export interface PublishTask {
  id: string;
  mode: Mode;
  idempotencyKey: string;
  requestHash: string;
  content: string;
  replyContent: string | null;
  mediaIds?: string[];
  status: PublishStatus;
  publishedTweetId: string | null;
  replyTweetId: string | null;
  estimatedCostMicros: number;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface TaskStore {
  getByKey(key: string): Promise<PublishTask | null>;
  create(task: PublishTask): Promise<PublishTask>;
  update(task: PublishTask): Promise<void>;
  list(mode?: Mode, options?: PublishTaskQuery): Promise<PublishTask[]>;
}
export interface PublishTaskQuery {
  /** Inclusive task creation time; updatedSince selects the latest send/state change instead. */
  since?: string; updatedSince?: string; statuses?: PublishStatus[]; limit?: number;
}
export interface WatchedKeyword {
  id: string;
  mode: Mode;
  keyword: string;
  minLikes: number;
  lang: string;
  cronIntervalMin: number;
  isActive: boolean;
  createdAt: string;
  lastFetchedAt: string | null;
}
export type KeywordInput = Pick<WatchedKeyword, 'keyword' | 'minLikes' | 'lang' | 'cronIntervalMin' | 'isActive'>;
export interface KeywordStore {
  list(mode?: Mode): Promise<WatchedKeyword[]>;
  create(input: KeywordInput, mode?: Mode): Promise<WatchedKeyword>;
  update(id: string, input: Partial<KeywordInput>, mode?: Mode): Promise<WatchedKeyword | null>;
  markFetched(id: string, fetchedAt: string, mode?: Mode): Promise<void>;
  delete(id: string, mode?: Mode): Promise<boolean>;
}
