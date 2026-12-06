import { PrismaPg } from '@prisma/adapter-pg';
import { Redis } from 'ioredis';
import { PrismaClient } from './generated/prisma/client.js';
import { PrismaLedger } from './ledger.js';
import { PrismaKeywords, PrismaSnapshots, PrismaTasks } from './repositories.js';
import { RedisCache } from './redis-cache.js';
import { PrismaBookmarks, PrismaDrafts, PrismaPreferences } from './product-repositories.js';
import { PrismaScheduledPosts } from './scheduled-repository.js';
import { PrismaSecrets } from './secret-repositories.js';
import { PrismaAutomationStore } from './automation-repository.js';

export { PrismaLedger, PrismaKeywords, PrismaSnapshots, PrismaTasks, RedisCache };
export { PrismaBookmarks, PrismaDrafts, PrismaPreferences };
export { PrismaScheduledPosts };
export { PrismaSecrets };
export { PrismaAutomationStore };
export { PrismaClient } from './generated/prisma/client.js';

export function createDatabaseClient(databaseUrl: string, options: { maxConnections?: number } = {}): PrismaClient {
  const max = options.maxConnections ?? 10;
  if (!Number.isInteger(max) || max < 1 || max > 100) throw new RangeError('Database pool size must be 1–100');
  const schema = new URL(databaseUrl).searchParams.get('schema') ?? 'public';
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl, max }, { schema }) });
}

export function createPersistence(options: { databaseUrl: string; redisUrl: string; cachePrefix?: string; databasePoolMax?: number }) {
  const prisma = createDatabaseClient(options.databaseUrl, { maxConnections: options.databasePoolMax });
  const redis = new Redis(options.redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 3000 });
  return {
    ledger: new PrismaLedger(prisma),
    cache: new RedisCache(redis, { prefix: options.cachePrefix }),
    snapshots: new PrismaSnapshots(prisma),
    tasks: new PrismaTasks(prisma),
    keywords: new PrismaKeywords(prisma),
    bookmarks: new PrismaBookmarks(prisma),
    drafts: new PrismaDrafts(prisma),
    preferences: new PrismaPreferences(prisma),
    scheduled: new PrismaScheduledPosts(prisma),
    automation: new PrismaAutomationStore(prisma),
    async isMediaReferenced(mode: 'mock' | 'live', id: string): Promise<boolean> {
      const counts = await Promise.all([
        prisma.publishTask.count({ where: { mode, mediaPaths: { array_contains: [id] } } }),
        prisma.draft.count({ where: { mode, mediaIds: { array_contains: [id] } } }),
        prisma.scheduledPost.count({ where: { mode, status: { not: 'cancelled' }, mediaIds: { array_contains: [id] } } }),
      ]);
      return counts.some(count => count > 0);
    },
    secrets: new PrismaSecrets(prisma),
    async close() { await Promise.all([prisma.$disconnect(), redis.quit()]); },
  };
}
