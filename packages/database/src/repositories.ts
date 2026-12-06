import { DomainError, type KeywordInput, type KeywordStore, type Mode, type PublishTask, type PublishTaskQuery, type Snapshot, type SnapshotStore, type TaskStore, type WatchedKeyword } from '@x-pulse/core';
import { PrismaClient, Prisma } from './generated/prisma/client.js';

export class PrismaSnapshots implements SnapshotStore {
  constructor(private readonly prisma: PrismaClient) {}

  async get(key: string): Promise<Snapshot | null> {
    const row = await this.prisma.postSnapshot.findUnique({ where: { sourceKey: key } });
    return row ? { key: row.sourceKey, posts: row.posts as unknown as Snapshot['posts'], cachedAt: row.fetchedAt.toISOString() } : null;
  }

  async save(snapshot: Snapshot): Promise<void> {
    const data = { posts: snapshot.posts as unknown as Prisma.InputJsonValue, fetchedAt: new Date(snapshot.cachedAt) };
    await this.prisma.postSnapshot.upsert({ where: { sourceKey: snapshot.key }, create: { sourceKey: snapshot.key, ...data }, update: data });
  }
}

function toTask(row: Prisma.PublishTaskGetPayload<object>): PublishTask {
  if (row.mode !== 'mock' && row.mode !== 'live') throw new Error('Invalid publish task mode');
  return {
    id: row.id, mode: row.mode, idempotencyKey: row.idempotencyKey, requestHash: row.requestHash,
    content: row.content, replyContent: row.replyContent, status: row.status,
    publishedTweetId: row.publishedTweetId, replyTweetId: row.replyTweetId,
    estimatedCostMicros: Number(row.estimatedCostMicros), errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    ...(Array.isArray(row.mediaPaths) && row.mediaPaths.length ? { mediaIds: row.mediaPaths as string[] } : {}),
  };
}

function taskData(task: PublishTask) {
  if (!Number.isSafeInteger(task.estimatedCostMicros) || task.estimatedCostMicros < 0) throw new RangeError('Invalid estimated cost');
  const { mediaIds, ...data } = task;
  return { ...data, mediaPaths: mediaIds ?? [], estimatedCostMicros: BigInt(task.estimatedCostMicros), createdAt: new Date(task.createdAt), updatedAt: new Date(task.updatedAt) };
}

export class PrismaTasks implements TaskStore {
  constructor(private readonly prisma: PrismaClient) {}

  async getByKey(key: string): Promise<PublishTask | null> {
    const row = await this.prisma.publishTask.findUnique({ where: { idempotencyKey: key } });
    return row ? toTask(row) : null;
  }

  async create(task: PublishTask): Promise<PublishTask> {
    // The empty update leaves a concurrent winner's durable state unchanged.
    try {
      const row = await this.prisma.publishTask.upsert({
        where: { idempotencyKey: task.idempotencyKey }, create: taskData(task), update: {},
      });
      return toTask(row);
    } catch (error) {
      // Prisma may emulate an upsert with an empty update. Its unique constraint
      // still arbitrates concurrent creators; return the durable winner.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const existing = await this.getByKey(task.idempotencyKey);
      if (!existing) throw error;
      return existing;
    }
  }

  async update(task: PublishTask): Promise<void> {
    const { id, mode, idempotencyKey, requestHash, createdAt, ...data } = taskData(task);
    await this.prisma.publishTask.update({ where: { id }, data });
  }

  async list(mode?: Mode, options: PublishTaskQuery = {}): Promise<PublishTask[]> {
    return (await this.prisma.publishTask.findMany({ where: { ...(mode ? { mode } : {}), ...(options.statuses ? { status: { in: options.statuses } } : {}), ...(options.since ? { createdAt: { gte: new Date(options.since) } } : {}), ...(options.updatedSince ? { updatedAt: { gte: new Date(options.updatedSince) } } : {}) }, orderBy: { createdAt: 'desc' }, take: Math.max(1, Math.min(10000, options.limit ?? 100)) })).map(toTask);
  }
}

function toKeyword(row: Prisma.WatchedKeywordGetPayload<object>): WatchedKeyword {
  return {
    id: row.id, keyword: row.keyword, minLikes: row.minLikes, lang: row.lang,
    cronIntervalMin: row.cronIntervalMin, isActive: row.isActive, createdAt: row.createdAt.toISOString(),
    mode: row.mode as Mode, lastFetchedAt: row.lastFetchedAt?.toISOString() ?? null,
  };
}

export class PrismaKeywords implements KeywordStore {
  constructor(private readonly prisma: PrismaClient) {}

  async list(mode: Mode = 'mock'): Promise<WatchedKeyword[]> {
    return (await this.prisma.watchedKeyword.findMany({ where: { mode }, orderBy: { createdAt: 'desc' } })).map(toKeyword);
  }

  async create(input: KeywordInput, mode: Mode = 'mock'): Promise<WatchedKeyword> {
    const data = { ...input, mode, keyword: input.keyword.trim(), lang: input.lang.trim().toLowerCase() };
    try {
      return toKeyword(await this.prisma.watchedKeyword.create({ data }));
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      throw new DomainError('KEYWORD_EXISTS', 409, 'This keyword and language are already monitored');
    }
  }

  async update(id: string, input: Partial<KeywordInput>, mode: Mode = 'mock'): Promise<WatchedKeyword | null> {
    const data = { ...input, ...(input.keyword !== undefined ? { keyword: input.keyword.trim() } : {}), ...(input.lang !== undefined ? { lang: input.lang.trim().toLowerCase() } : {}) };
    try {
      return await this.prisma.$transaction(async tx => {
        if (!(await tx.watchedKeyword.updateMany({ where: { id, mode }, data })).count) return null;
        const row = await tx.watchedKeyword.findUnique({ where: { id } });
        return row ? toKeyword(row) : null;
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      throw new DomainError('KEYWORD_EXISTS', 409, 'This keyword and language are already monitored');
    }
  }
  async markFetched(id: string, fetchedAt: string, mode: Mode = 'mock'): Promise<void> {
    await this.prisma.watchedKeyword.updateMany({ where: { id, mode }, data: { lastFetchedAt: new Date(fetchedAt) } });
  }
  async delete(id: string, mode: Mode = 'mock'): Promise<boolean> {
    return (await this.prisma.watchedKeyword.deleteMany({ where: { id, mode } })).count > 0;
  }
}
