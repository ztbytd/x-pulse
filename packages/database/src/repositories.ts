import { DomainError, type KeywordStore, type Mode, type PublishTask, type Snapshot, type SnapshotStore, type TaskStore, type WatchedKeyword } from '@x-pulse/core';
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
  };
}

function taskData(task: PublishTask) {
  if (!Number.isSafeInteger(task.estimatedCostMicros) || task.estimatedCostMicros < 0) throw new RangeError('Invalid estimated cost');
  return { ...task, estimatedCostMicros: BigInt(task.estimatedCostMicros), createdAt: new Date(task.createdAt), updatedAt: new Date(task.updatedAt) };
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

  async list(mode?: Mode): Promise<PublishTask[]> {
    return (await this.prisma.publishTask.findMany({ where: mode ? { mode } : {}, orderBy: { createdAt: 'desc' }, take: 100 })).map(toTask);
  }
}

function toKeyword(row: Prisma.WatchedKeywordGetPayload<object>): WatchedKeyword {
  return {
    id: row.id, keyword: row.keyword, minLikes: row.minLikes, lang: row.lang,
    cronIntervalMin: row.cronIntervalMin, isActive: row.isActive, createdAt: row.createdAt.toISOString(),
  };
}

export class PrismaKeywords implements KeywordStore {
  constructor(private readonly prisma: PrismaClient) {}

  async list(): Promise<WatchedKeyword[]> {
    return (await this.prisma.watchedKeyword.findMany({ orderBy: { createdAt: 'desc' } })).map(toKeyword);
  }

  async create(input: Omit<WatchedKeyword, 'id' | 'createdAt'>): Promise<WatchedKeyword> {
    const data = { ...input, keyword: input.keyword.trim(), lang: input.lang.trim().toLowerCase() };
    try {
      return toKeyword(await this.prisma.watchedKeyword.create({ data }));
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      throw new DomainError('KEYWORD_EXISTS', 409, 'This keyword and language are already monitored');
    }
  }

  async delete(id: string): Promise<boolean> {
    return (await this.prisma.watchedKeyword.deleteMany({ where: { id } })).count > 0;
  }
}
