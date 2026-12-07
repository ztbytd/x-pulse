import type { Mode, Post, ScheduledPost, ScheduledStore, ScheduleStatus } from '@x-pulse/core';
import { PrismaClient, Prisma } from './generated/prisma/client.js';

function fromRow(row: Prisma.ScheduledPostGetPayload<object>): ScheduledPost {
  if (row.mode !== 'mock' && row.mode !== 'live') throw new Error('Invalid scheduled post mode');
  return {
    ...row, mode: row.mode, mediaIds: row.mediaIds as string[], mediaVersions: row.mediaVersions as number[], sourcePosts: row.sourcePosts as unknown as Post[],
    scheduledAt: row.scheduledAt.toISOString(), nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  };
}
function data(row: ScheduledPost) {
  return { ...row, sourcePosts: (row.sourcePosts ?? []) as unknown as Prisma.InputJsonValue, scheduledAt: new Date(row.scheduledAt), nextAttemptAt: row.nextAttemptAt ? new Date(row.nextAttemptAt) : null, createdAt: new Date(row.createdAt), updatedAt: new Date(row.updatedAt) };
}

export class PrismaScheduledPosts implements ScheduledStore {
  constructor(private readonly prisma: PrismaClient) {}
  async list(mode: Mode): Promise<ScheduledPost[]> {
    return (await this.prisma.scheduledPost.findMany({ where: { mode }, orderBy: { scheduledAt: 'asc' } })).map(fromRow);
  }
  async get(id: string, mode: Mode): Promise<ScheduledPost | null> {
    const row = await this.prisma.scheduledPost.findFirst({ where: { id, mode } });
    return row ? fromRow(row) : null;
  }
  async getByKey(idempotencyKey: string): Promise<ScheduledPost | null> {
    const row = await this.prisma.scheduledPost.findUnique({ where: { idempotencyKey } });
    return row ? fromRow(row) : null;
  }
  async create(post: ScheduledPost): Promise<ScheduledPost> {
    try { return fromRow(await this.prisma.scheduledPost.upsert({ where: { idempotencyKey: post.idempotencyKey }, create: data(post), update: {} })); }
    catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const existing = await this.getByKey(post.idempotencyKey);
      if (!existing) throw error;
      return existing;
    }
  }
  async claim(id: string, mode: Mode, now: string): Promise<ScheduledPost | null> {
    const date = new Date(now);
    return this.prisma.$transaction(async tx => {
      const claimed = await tx.scheduledPost.updateMany({
        where: { id, mode, status: { in: ['scheduled', 'blocked'] }, scheduledAt: { lte: date }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: date } }] },
        data: { status: 'running', attempts: { increment: 1 }, updatedAt: date },
      });
      if (!claimed.count) return null;
      return fromRow(await tx.scheduledPost.findUniqueOrThrow({ where: { id } }));
    });
  }
  async update(post: ScheduledPost, expectedStatus?: ScheduleStatus): Promise<boolean> {
    const { id, mode, idempotencyKey, requestHash, createdAt, ...update } = data(post);
    return (await this.prisma.scheduledPost.updateMany({ where: { id, mode, ...(expectedStatus ? { status: expectedStatus } : {}) }, data: update })).count > 0;
  }
  async cancel(id: string, mode: Mode, now: string): Promise<ScheduledPost | null> {
    return this.prisma.$transaction(async tx => {
      const changed = await tx.scheduledPost.updateMany({ where: { id, mode, status: { in: ['scheduled', 'blocked'] } }, data: { status: 'cancelled', updatedAt: new Date(now) } });
      if (!changed.count) return null;
      return fromRow(await tx.scheduledPost.findUniqueOrThrow({ where: { id } }));
    });
  }
}
