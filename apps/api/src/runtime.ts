import {
  BudgetGuard, FeedService, PublishService, MockReadAdapter, MockWriteAdapter,
  MemoryCache, MemoryLedger, MemorySnapshots, MemoryTasks, MemoryKeywords,
} from '@x-pulse/core';
import { TwitterApiIoReader, XOfficialWriter } from '@x-pulse/gateway';
import type { Config } from './config.js';

export async function createRuntime(config: Config) {
  const storage = config.STORAGE_MODE === 'persistent'
    ? await (await import('@x-pulse/database')).createPersistence({ databaseUrl: config.DATABASE_URL, redisUrl: config.REDIS_URL })
    : { cache: new MemoryCache(), ledger: new MemoryLedger(), snapshots: new MemorySnapshots(), tasks: new MemoryTasks(), keywords: new MemoryKeywords(), close: async () => {} };
  const reader = config.MOCK_MODE ? new MockReadAdapter() : new TwitterApiIoReader({
    apiKey: config.TWITTERAPI_IO_KEY!, readPageCostMicros: config.READ_PAGE_COST_MICROS!, trendsRequestCostMicros: config.TRENDS_REQUEST_COST_MICROS!,
  });
  const writer = config.MOCK_MODE ? new MockWriteAdapter() : new XOfficialWriter({
    appKey: config.X_APP_KEY!, appSecret: config.X_APP_SECRET!, accessToken: config.X_ACCESS_TOKEN!, accessSecret: config.X_ACCESS_SECRET!,
    textCostMicros: config.X_TEXT_COST_MICROS!, urlCostMicros: config.X_URL_COST_MICROS!,
  });
  const budget = new BudgetGuard(storage.ledger, { monthlyLimitMicros: config.monthlyLimitMicros });
  return {
    feed: new FeedService({ reader, cache: storage.cache, snapshots: storage.snapshots, budget, cacheTtlSeconds: config.CACHE_TTL_SECONDS }),
    publish: new PublishService({ writer, cache: storage.cache, tasks: storage.tasks, budget }),
    budget, keywords: storage.keywords, tasks: storage.tasks,
    mode: reader.mode, adminToken: config.ADMIN_TOKEN,
    close: storage.close,
  };
}
