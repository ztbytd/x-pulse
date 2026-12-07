import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import {
  BudgetGuard, FeedService, PublishService, MockReadAdapter, MockWriteAdapter,
  MemoryCache, MemoryLedger, MemorySnapshots, MemoryTasks, MemoryKeywords,
  MemoryBookmarks, MemoryDrafts, MemoryPreferences, MemoryScheduledPosts,
  MemorySecrets, CredentialVault, FilesystemMediaStore, type UserPreferences,
  MemoryAutomationStore,
} from '@x-pulse/core';
import { ManagedReadAdapter, ManagedWriteAdapter, ManagedConnectionTester, XOAuth2Service, ContentSettingsService, AutomationGateway, XHotResearch } from '@x-pulse/gateway';
import { createScheduling, AutomationService, AutoRunner } from '@x-pulse/scheduler';
import type { Config } from './config.js';
import { createPacedXReadFetch } from './x-read-fetch.js';

export async function createRuntime(config: Config, options: { role?: 'api' | 'worker' } = {}) {
  const role = options.role ?? 'api';
  const storage = config.STORAGE_MODE === 'persistent'
    ? await (await import('@x-pulse/database')).createPersistence({ databaseUrl: config.DATABASE_URL, redisUrl: config.REDIS_URL, databasePoolMax: config.DATABASE_POOL_MAX })
    : {
      cache: new MemoryCache(), ledger: new MemoryLedger(), snapshots: new MemorySnapshots(),
      tasks: new MemoryTasks(), keywords: new MemoryKeywords(), bookmarks: new MemoryBookmarks(),
      drafts: new MemoryDrafts(), preferences: new MemoryPreferences(), scheduled: new MemoryScheduledPosts(),
      secrets: new MemorySecrets(), close: async () => {},
      automation: new MemoryAutomationStore(),
    };
  let scheduling: ReturnType<typeof createScheduling> | undefined;
  let autoRunner: AutoRunner | undefined;
  try {
    const mode = config.MOCK_MODE ? 'mock' as const : 'live' as const;
    const vault = new CredentialVault({
      store: storage.secrets, masterKey: config.MASTER_KEY,
      fallback: {
        twitterapi_io: { apiKey: config.TWITTERAPI_IO_KEY },
        x_official: { appKey: config.X_APP_KEY, appSecret: config.X_APP_SECRET, accessToken: config.X_ACCESS_TOKEN, accessSecret: config.X_ACCESS_SECRET },
      },
    });
    const xOAuth2 = new XOAuth2Service({ store: storage.secrets, cache: storage.cache, masterKey: config.MASTER_KEY, redirectUri: config.X_OAUTH2_REDIRECT_URI });
    const reader = config.MOCK_MODE ? new MockReadAdapter() : new ManagedReadAdapter({
      vault, readPageCostMicros: config.READ_PAGE_COST_MICROS!, trendsRequestCostMicros: config.TRENDS_REQUEST_COST_MICROS!,
      fetcher: createPacedXReadFetch({ cache: storage.cache, mode }),
    });
    const writer = config.MOCK_MODE ? new MockWriteAdapter() : new ManagedWriteAdapter({
      vault, oauth2: xOAuth2, pricing: { textCostMicros: config.X_TEXT_COST_MICROS!, urlCostMicros: config.X_URL_COST_MICROS!, mediaUploadCostMicros: config.X_MEDIA_UPLOAD_COST_MICROS!, mediaMetadataCostMicros: config.X_MEDIA_METADATA_COST_MICROS! },
    });
    const budget = new BudgetGuard(storage.ledger, { monthlyLimitMicros: config.monthlyLimitMicros, mode });
    const feed = new FeedService({ reader, cache: storage.cache, snapshots: storage.snapshots, budget, cacheTtlSeconds: config.CACHE_TTL_SECONDS });
    const defaultPreferences: UserPreferences = { cacheTtlSeconds: config.CACHE_TTL_SECONDS, monthlyBudgetUsd: config.monthlyLimitMicros / 1_000_000, defaultWoeid: config.DEFAULT_WOEID };
    async function refreshConfiguration() {
      const preferences = await storage.preferences.get(mode) ?? defaultPreferences;
      budget.updateLimit(Math.round(preferences.monthlyBudgetUsd * 1_000_000));
      feed.updateTtl(preferences.cacheTtlSeconds);
      return preferences;
    }
    const preferences = await refreshConfiguration();
    async function isMediaReferenced(currentMode: 'mock' | 'live', id: string): Promise<boolean> {
      if ('isMediaReferenced' in storage) return storage.isMediaReferenced(currentMode, id);
      const [tasks, drafts, scheduled] = await Promise.all([storage.tasks.list(currentMode), storage.drafts.list(currentMode), storage.scheduled.list(currentMode)]);
      return tasks.some(task => task.mediaIds?.includes(id)) || drafts.some(draft => draft.mediaIds.includes(id)) || scheduled.some(post => post.status !== 'cancelled' && post.mediaIds.includes(id));
    }
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const media = new FilesystemMediaStore({ directory: resolve(root, config.UPLOAD_DIR ?? 'uploads'), cache: storage.cache, isReferenced: isMediaReferenced });
    const publish = new PublishService({ writer, cache: storage.cache, tasks: storage.tasks, budget, media });
    const contentSettings = new ContentSettingsService({ store: storage.secrets, masterKey: config.MASTER_KEY });
    let allowProxyFakeIp = false;
    if (process.env.NODE_USE_ENV_PROXY === '1') {
      try {
        const proxy = new URL(process.env.HTTPS_PROXY ?? process.env.https_proxy ?? process.env.HTTP_PROXY ?? '');
        allowProxyFakeIp = ['http:', 'https:'].includes(proxy.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(proxy.hostname);
      } catch { /* Keep normal public-DNS validation when no local proxy is configured. */ }
    }
    const hotResearch = new XHotResearch({ feed, ensureReady: async () => { if ('ensureReady' in reader) await reader.ensureReady(); } });
    const contentGateway = new AutomationGateway({ settings: contentSettings, budget, mode, allowProxyFakeIp, hotResearch });
    async function withDraftMediaAssets<T>(ids: string[], save: () => Promise<T>): Promise<T> { return media.withAssets(mode, ids, () => save()); }
    scheduling = createScheduling({
      store: storage.scheduled, publish, feed, keywords: storage.keywords, budget, cache: storage.cache, mode,
      storageMode: config.STORAGE_MODE, redisUrl: config.REDIS_URL, worker: role === 'worker', refreshConfiguration: async () => { await refreshConfiguration(); },
      withMediaAssets: (ids, save) => media.withAssets(mode, ids, assets => save(assets.map(asset => asset.version))),
    });
    const automation = new AutomationService({
      store: storage.automation, engine: contentGateway, publish, tasks: storage.tasks, cache: storage.cache, mode,
      scheduler: scheduling.service,
      refreshConfiguration: async () => { await refreshConfiguration(); },
      ensurePublisherReady: async () => { if ('ensureReady' in writer) await writer.ensureReady(); },
    });
    if (config.STORAGE_MODE === 'memory' || role === 'worker') autoRunner = new AutoRunner(automation, { intervalMs: 15000 });
    const tester = new ManagedConnectionTester({ vault, oauth2: xOAuth2, readCostMicros: config.READ_CONNECTION_COST_MICROS, xCostMicros: config.X_CONNECTION_COST_MICROS });
    let closed = false;
    return {
      feed, publish, budget, media, scheduler: scheduling.service,
      keywords: storage.keywords, tasks: storage.tasks, mode, adminToken: config.ADMIN_TOKEN,
      auth: config.auth, authCache: storage.cache,
      credentials: { vault, budget, mode, tester },
      xOAuth2,
      automation: { service: automation, settings: contentSettings, gateway: contentGateway },
      product: { bookmarks: storage.bookmarks, drafts: storage.drafts, preferences: storage.preferences, budget, feed, mode, defaultPreferences, withMediaAssets: withDraftMediaAssets },
      settings: {
        storageMode: config.STORAGE_MODE, cacheTtlSeconds: preferences.cacheTtlSeconds,
        monthlyBudgetUsd: preferences.monthlyBudgetUsd, defaultWoeid: preferences.defaultWoeid,
        credentialsConfigured: { twitterapi_io: false, x_official: false },
        pricing: {
          textCostMicros: writer.textCostMicros, urlCostMicros: writer.urlCostMicros, readPageCostMicros: reader.maxReadCostMicros,
          mediaUploadCostMicros: writer.mediaUploadCostMicros ?? 0, mediaMetadataCostMicros: writer.mediaMetadataCostMicros ?? 0,
          readConnectionCostMicros: config.READ_CONNECTION_COST_MICROS, xConnectionCostMicros: config.X_CONNECTION_COST_MICROS,
        },
      },
      async start() { await scheduling!.start(); await autoRunner?.start(); },
      async close() {
        if (closed) return;
        closed = true;
        try { await autoRunner?.close(); await scheduling?.close(); } finally { await storage.close(); }
      },
    };
  } catch (error) {
    await autoRunner?.close().catch(() => undefined);
    await scheduling?.close().catch(() => undefined);
    await storage.close().catch(() => undefined);
    throw error;
  }
}
