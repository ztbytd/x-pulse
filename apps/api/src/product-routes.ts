import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  DomainError, type BookmarkStore, type BudgetGuard, type DraftStore, type FeedService,
  type Mode, type PreferencesStore, type UserPreferences,
} from '@x-pulse/core';

export interface ProductRouteOptions {
  bookmarks: BookmarkStore;
  drafts: DraftStore;
  preferences: PreferencesStore;
  budget: BudgetGuard;
  feed: FeedService;
  mode: Mode;
  defaultPreferences: UserPreferences;
  withMediaAssets?: <T>(ids: string[], save: () => Promise<T>) => Promise<T>;
}

const httpUrl = z.string().url().max(4000).refine(value => {
  try { return ['http:', 'https:'].includes(new URL(value).protocol); }
  catch { return false; }
}, 'URL must use HTTP or HTTPS');
const metric = z.number().int().nonnegative().safe();
const avatarUrl = z.string().url().max(4000).refine(value => {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; }
  catch { return false; }
}, 'Avatar URL must use HTTPS without credentials');
const post = z.object({
  id: z.string().min(1).max(100), text: z.string().max(100_000),
  authorHandle: z.string().min(1).max(100), authorName: z.string().max(500),
  authorAvatarUrl: avatarUrl.optional(),
  lang: z.string().min(1).max(20), likes: metric, retweets: metric, replies: metric, views: metric,
  createdAt: z.string().datetime({ offset: true }), url: httpUrl, mediaUrls: z.array(httpUrl).max(4),
  isReply: z.boolean(), isRetweet: z.boolean(), hotScore: z.number().finite().nonnegative().optional(),
}).strict();
const bookmarkBody = z.object({ post, note: z.string().max(5000).default('') }).strict();
const draftBody = z.object({
  content: z.string().max(10_000), allowUrl: z.boolean().default(false), splitUrlToReply: z.boolean().default(false),
  mediaIds: z.array(z.string().uuid()).max(4).refine(ids => new Set(ids).size === ids.length).default([]),
}).strict();
const idParams = z.object({ id: z.string().uuid() }).strict();
const preferencesPatch = z.object({
  cacheTtlSeconds: z.number().int().refine(value => [300, 900, 1800, 3600].includes(value), 'Choose 300, 900, 1800 or 3600 seconds').optional(),
  monthlyBudgetUsd: z.number().min(0).max(999999).refine(value => /^\d+(?:\.\d{1,6})?$/.test(String(value)), 'Use at most six decimal places').optional(),
  defaultWoeid: z.number().int().positive().max(2_147_483_647).optional(),
}).strict().refine(value => Object.keys(value).length > 0, 'Provide at least one preference');

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new DomainError('VALIDATION_ERROR', 400, result.error.issues.map(issue => `${issue.path.join('.') || 'request'}: ${issue.message}`).join('; '));
  return result.data;
}

/** Register after the application's authentication hook. */
export function registerProductRoutes(app: FastifyInstance, options: ProductRouteOptions): void {
  const { mode, bookmarks, drafts, preferences, budget, feed, defaultPreferences } = options;
  let updateQueue: Promise<void> = Promise.resolve();

  app.get('/api/v1/bookmarks', async () => ({ bookmarks: await bookmarks.list(mode), mode }));
  app.post('/api/v1/bookmarks', async (request, reply) => {
    const input = parse(bookmarkBody, request.body);
    return reply.code(201).send({ bookmark: await bookmarks.save(mode, input), mode });
  });
  app.delete('/api/v1/bookmarks/:id', async (request, reply) => {
    const { id } = parse(idParams, request.params);
    if (!await bookmarks.delete(mode, id)) throw new DomainError('NOT_FOUND', 404, '收藏不存在');
    return reply.code(204).send();
  });

  app.get('/api/v1/drafts', async () => ({ drafts: await drafts.list(mode), mode }));
  app.post('/api/v1/drafts', async (request, reply) => {
    const input = parse(draftBody, request.body);
    const save = () => drafts.create(mode, input);
    const draft = options.withMediaAssets ? await options.withMediaAssets(input.mediaIds, save) : await save();
    return reply.code(201).send({ draft, mode });
  });
  app.put('/api/v1/drafts/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const input = parse(draftBody, request.body);
    const save = () => drafts.update(mode, id, input);
    const draft = options.withMediaAssets ? await options.withMediaAssets(input.mediaIds, save) : await save();
    if (!draft) throw new DomainError('NOT_FOUND', 404, '草稿不存在');
    return { draft, mode };
  });
  app.delete('/api/v1/drafts/:id', async (request, reply) => {
    const { id } = parse(idParams, request.params);
    if (!await drafts.delete(mode, id)) throw new DomainError('NOT_FOUND', 404, '草稿不存在');
    return reply.code(204).send();
  });

  app.get('/api/v1/preferences', async () => ({ ...(await preferences.get(mode) ?? defaultPreferences), mode, scope: 'single-process' }));
  app.patch('/api/v1/preferences', async (request) => {
    const patch = parse(preferencesPatch, request.body);
    // Commit and local application are serialized together, so one concurrent
    // save cannot apply an older value after a newer save has completed.
    const previous = updateQueue;
    let release!: () => void;
    updateQueue = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try {
      const saved = await preferences.update(mode, patch, defaultPreferences);
      budget.updateLimit(Math.round(saved.monthlyBudgetUsd * 1_000_000));
      feed.updateTtl(saved.cacheTtlSeconds);
      return { ...saved, mode, scope: 'single-process' };
    } finally {
      release();
    }
  });
}
