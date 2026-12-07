export type Mode = 'mock' | 'live';
export interface PostMedia { type:'photo'|'video'|'animated_gif';url:string;previewUrl?:string;altText?:string }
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
export interface FeedResult {
    posts: Post[];
    meta: {
        fromCache: boolean;
        stale: boolean;
        cachedAt: string;
        estimatedCostUsd: number;
        mode: Mode;
        reason?: string;
    };
}
export interface Trend {
    name: string;
    query: string;
}
export interface Session {
    authenticated: boolean;
    user?: {
        username: string;
    } | null;
    mode: Mode;
    demoAvailable: boolean;
}
export interface Keyword {
    id: string;
    keyword: string;
    minLikes: number;
    lang: string;
    cronIntervalMin: number;
    isActive: boolean;
    createdAt: string;
    lastFetchedAt?:string|null;
}
export interface Bookmark {
    id: string;
    mode: Mode;
    post: Post;
    note: string;
    createdAt: string;
}
export interface MediaAsset { id:string;mode:Mode;mimeType:'image/jpeg'|'image/png'|'image/webp';size:number;alt:string;version:number;createdAt:string;updatedAt:string;previewUrl?:string }
export interface ScheduledPost { id:string;mode:Mode;content:string;allowUrl:boolean;splitUrlToReply:boolean;mediaIds:string[];mediaVersions:number[];sourcePosts?:Post[];scheduledAt:string;status:'scheduled'|'running'|'completed'|'blocked'|'failed'|'cancelled'|'uncertain';attempts:number;nextAttemptAt:string|null;error:string|null;createdAt:string;updatedAt:string }
export interface Draft {
    id: string;
    mode: Mode;
    content: string;
    allowUrl: boolean;
    splitUrlToReply: boolean;
    mediaIds?:string[];
    createdAt: string;
    updatedAt: string;
}
export interface PublishTask {
    id: string;
    mode: Mode;
    content: string;
    replyContent: string | null;
    mediaIds?:string[];
    status: 'publishing' | 'published' | 'failed' | 'uncertain' | 'partial';
    publishedTweetId: string | null;
    replyTweetId: string | null;
    estimatedCostMicros: number;
    errorMessage: string | null;
    createdAt: string;
    updatedAt: string;
}
export interface Preferences {
    cacheTtlSeconds: 300 | 900 | 1800 | 3600;
    monthlyBudgetUsd: number;
    defaultWoeid: number;
    mode: Mode;
    scope: 'single-process';
}
export interface Settings {
    mode: Mode;
    storageMode: string;
    cacheTtlSeconds: number;
    monthlyBudgetUsd: number;
    defaultWoeid: number;
    credentialsConfigured: {
        twitterapi_io: boolean;
        x_official: boolean;
    };
    masterKeyConfigured?: boolean;
    credentials?: Record<CredentialProvider, CredentialStatus>;
    pricing: {
        textCostMicros: number;
        urlCostMicros: number;
        readPageCostMicros: number;
        mediaUploadCostMicros?:number;
        mediaMetadataCostMicros?:number;
        readConnectionCostMicros?: number;
        xConnectionCostMicros?: number;
    };
    capabilities: {
        media: boolean;
        scheduling: boolean;
        drafts?: boolean;
        bookmarks?: boolean;
        polling?: boolean;
    };
    auth?: {
        demoAvailable: boolean;
        cookieSecure: boolean;
    };
    preferencesScope?: string;
}
export type CredentialProvider = 'twitterapi_io' | 'x_official';
export interface CredentialStatus {
    provider: CredentialProvider;
    configured: boolean;
    stored: boolean;
    source: 'none' | 'environment' | 'encrypted' | 'disabled';
    fields: Record<string, { configured: boolean; suffix: string | null }>;
    errorCode?: 'MASTER_KEY_REQUIRED' | 'CREDENTIAL_DECRYPT_FAILED';
}
export interface CredentialOverview {
    masterKeyConfigured: boolean;
    providers: Record<CredentialProvider, CredentialStatus>;
}
export interface BillingSummary {
    month: string;
    spentMicros: number;
    reservedMicros: number;
    readMicros: number;
    writeMicros: number;
    requests: number;
    cacheHits: number;
    budgetMicros: number;
    remainingMicros: number;
    usedPercent: number;
    watermark: 'normal' | 'warning' | 'exhausted';
    estimatedCostUsd: number;
    reservedCostUsd: number;
    readCostUsd: number;
    writeCostUsd: number;
    cacheHitRate: number;
    daily: {
        date: string;
        readMicros: number;
        writeMicros: number;
        reservedMicros: number;
    }[];
    mode: Mode;
}
export interface UsageRecord {
    id: string;
    month: string;
    kind: 'read' | 'write' | 'trends';
    provider: string;
    operationKey: string;
    reservedMicros: number;
    costMicros: number;
    status: 'reserved' | 'charged' | 'released' | 'uncertain';
    itemsCount: number;
    cacheHit: boolean;
    createdAt: string;
    httpStatus?: number;
}
