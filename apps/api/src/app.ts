import Fastify, { type FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  DomainError,
  type BudgetGuard,
  type FeedService,
  type PublishService,
  type KeywordStore,
  type TaskStore,
  type Mode,
  type FeedQuery,
  MemoryCache,
  type CacheStore,
  type MediaStore,
} from '@x-pulse/core';
import type { SchedulerService } from '@x-pulse/scheduler';
import { registerAuth, type AuthConfig } from './auth.js';
import { registerProductRoutes, type ProductRouteOptions } from './product-routes.js';
import { registerMediaRoutes } from './media-routes.js';
import { registerScheduleRoutes } from './schedule-routes.js';
import { registerCredentialRoutes, type CredentialRouteOptions } from './credential-routes.js';
import { registerOAuthRoutes, type OAuthRouteOptions } from './oauth-routes.js';
import { registerAutomationRoutes, type AutomationRouteOptions } from './automation-routes.js';

export interface RuntimeSettings {
  storageMode: 'memory' | 'persistent';
  cacheTtlSeconds: number;
  monthlyBudgetUsd: number;
  defaultWoeid: number;
  credentialsConfigured: { twitterapi_io: boolean; x_official: boolean };
  pricing: { textCostMicros: number; urlCostMicros: number; readPageCostMicros: number; mediaUploadCostMicros?: number; mediaMetadataCostMicros?: number; readConnectionCostMicros?: number; xConnectionCostMicros?: number };
}

export interface AppOptions {
  feed: FeedService;
  publish: PublishService;
  budget: BudgetGuard;
  keywords: KeywordStore;
  tasks: TaskStore;
  mode: Mode;
  adminToken?: string;
  logger?: boolean;
  auth?: AuthConfig;
  authCache?: CacheStore;
  settings?: RuntimeSettings;
  product?: ProductRouteOptions;
  media?: MediaStore;
  scheduler?: SchedulerService;
  credentials?: CredentialRouteOptions;
  xOAuth2?: OAuthRouteOptions['service'];
  automation?: AutomationRouteOptions;
}

const queryBoolean = z.enum(['true', 'false']).transform((value) => value === 'true');
const queryInteger = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().safe());
const feedFields = {
  limit: z.enum(['10', '20']).default('20').transform((value) => Number(value) as 10 | 20),
  lang: z.string().trim().regex(/^[a-zA-Z-]{2,16}$/).optional(),
  minLikes: queryInteger.pipe(z.number().min(0).max(1_000_000_000)).default(100),
  sortBy: z.enum(['score', 'likes', 'views', 'retweets']).default('score'),
  excludeReplies: queryBoolean.default(true),
  excludeRetweets: queryBoolean.default(true),
  windowHours: z.enum(['24', '168']).default('24').transform((value) => Number(value) as 24 | 168),
  woeid: queryInteger.pipe(z.number().positive().max(2_147_483_647)).default(1),
  forceRefresh: queryBoolean.default(false),
};
const hotQuery = z.object(feedFields).strict();
const searchQuery = z.object({ ...feedFields, q: z.string().trim().min(1).max(500) }).strict();
const trendsQuery = z.object({ woeid: feedFields.woeid, forceRefresh: feedFields.forceRefresh }).strict();
const monthQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() }).strict();
const keywordBody = z.object({
  keyword: z.string().trim().min(1).max(200),
  minLikes: z.number().int().min(0).max(1_000_000_000).default(100),
  lang: z.string().trim().regex(/^(?:[a-zA-Z-]{2,16})?$/).default(''),
  cronIntervalMin: z.number().int().min(15).max(10080).default(120),
  isActive: z.boolean().default(true),
}).strict();
const publishBody = z.object({
  content: z.string().max(10_000),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/),
  allowUrl: z.boolean().default(false),
  splitUrlToReply: z.boolean().default(false),
  scheduledAt: z.string().datetime({ offset: true }).optional(),
  mediaIds: z.array(z.string().uuid()).max(4).optional(),
  mediaVersions: z.array(z.number().int().positive()).max(4).optional(),
}).strict();

function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new DomainError('VALIDATION_ERROR', 400, result.error.issues.map((issue) => `${issue.path.join('.') || 'request'}: ${issue.message}`).join('; '));
  }
  return result.data;
}

/** The entrypoint restricts unauthenticated mock mode to the loopback interface. */
export function buildApp(options: AppOptions) {
  if (options.mode === 'live' && !options.adminToken) {
    throw new Error('Live mode requires ADMIN_TOKEN');
  }
  const app = Fastify({
    bodyLimit: 1_048_576,
    logger: options.logger ? {
      redact: ['req.headers.authorization', 'req.headers.cookie'],
      serializers: {
        req(request) {
          // OAuth authorization codes and state must never enter access logs.
          return { method: request.method, url: request.url?.split('?')[0], hostname: request.hostname, remoteAddress: request.ip };
        },
      },
    } : false,
    trustProxy: false,
  });
  const refreshWindows = new Map<string, { startedAt: number; count: number }>();
  const auth = registerAuth(app, { config: options.auth, cache: options.authCache ?? new MemoryCache(), mode: options.mode, adminToken: options.adminToken });

  function limitRefresh(request: FastifyRequest, force: boolean) {
    if (!force) return;
    const now = Date.now();
    for (const [key, window] of refreshWindows) {
      if (now - window.startedAt >= 60_000) refreshWindows.delete(key);
    }
    let window = refreshWindows.get(request.ip);
    if (!window) {
      if (refreshWindows.size >= 1000) {
        throw new DomainError('RATE_LIMITED', 429, '强制刷新请求过多，请稍后重试');
      }
      window = { startedAt: now, count: 0 };
      refreshWindows.set(request.ip, window);
    }
    if (window.count >= 2) throw new DomainError('RATE_LIMITED', 429, '每分钟最多强制刷新两次');
    window.count += 1;
  }

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof DomainError) {
      if (error.statusCode === 429 && !reply.hasHeader('Retry-After')) reply.header('Retry-After', '60');
      return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
    }
    const statusCode = typeof error === 'object' && error !== null && 'statusCode' in error ? Number(error.statusCode) : 500;
    if (statusCode >= 400 && statusCode < 500) {
      return reply.code(statusCode).send({ error: { code: 'INVALID_REQUEST', message: '请求格式不正确' } });
    }
    request.log.error({ event: 'request_failed', errorType: error instanceof Error ? error.name : 'UnknownError' });
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用' } });
  });

  app.get('/health', async () => ({ status: 'ok', service: 'x-pulse-api', mode: options.mode }));
  if (options.product) registerProductRoutes(app, options.product);
  if (options.media) registerMediaRoutes(app, { media: options.media, mode: options.mode });
  if (options.scheduler) registerScheduleRoutes(app, { service: options.scheduler, mode: options.mode });
  if (options.credentials) registerCredentialRoutes(app, options.credentials);
  if (options.xOAuth2) registerOAuthRoutes(app, { service: options.xOAuth2, browserBinding: auth.browserBinding });
  if (options.automation) registerAutomationRoutes(app, options.automation);

  app.get('/api/v1/settings', async () => {
    const settings = options.settings ?? {
      storageMode: 'memory', cacheTtlSeconds: options.feed.cacheTtlSeconds,
      monthlyBudgetUsd: options.budget.monthlyLimitMicros / 1_000_000, defaultWoeid: 1,
      credentialsConfigured: { twitterapi_io: false, x_official: false },
      pricing: { textCostMicros: 0, urlCostMicros: 0, readPageCostMicros: 0 },
    };
    const preferences = options.product ? await options.product.preferences.get(options.mode) : null;
    const credentialStatuses = options.credentials ? await options.credentials.vault.statuses() : undefined;
    const oauthStatus = options.xOAuth2 ? await options.xOAuth2.status() : undefined;
    const useOAuth2 = options.xOAuth2 ? await options.xOAuth2.hasClient() : false;
    const credentialsConfigured = {
      twitterapi_io: credentialStatuses?.twitterapi_io.configured ?? settings.credentialsConfigured.twitterapi_io,
      x_official: useOAuth2 ? Boolean(oauthStatus?.authorized) : credentialStatuses?.x_official.configured ?? settings.credentialsConfigured.x_official,
    };
    return {
      ...settings, mode: options.mode,
      credentialsConfigured,
      ...(credentialStatuses ? { masterKeyConfigured: options.credentials!.vault.masterKeyConfigured } : {}),
      cacheTtlSeconds: options.feed.cacheTtlSeconds,
      monthlyBudgetUsd: options.budget.monthlyLimitMicros / 1_000_000,
      defaultWoeid: preferences?.defaultWoeid ?? settings.defaultWoeid,
      capabilities: { media: Boolean(options.media), scheduling: Boolean(options.scheduler), drafts: Boolean(options.product), bookmarks: Boolean(options.product), polling: Boolean(options.scheduler), oauth2: Boolean(options.xOAuth2), automation: Boolean(options.automation) },
      auth: { demoAvailable: options.auth?.demoAvailable ?? false, cookieSecure: options.auth?.secureCookies ?? false },
      preferencesScope: options.settings?.storageMode === 'persistent' ? 'shared-database' : 'single-process',
    };
  });

  app.get('/api/v1/hot/posts', async (request) => {
    const query = parse(hotQuery, request.query);
    if (options.mode === 'live' && query.woeid !== 1) {
      throw new DomainError('REGION_FEED_UNSUPPORTED', 422, '当前真实热门候选集支持全球查询；地区筛选仅适用于趋势接口');
    }
    limitRefresh(request, query.forceRefresh);
    return options.feed.getPosts({ ...query, source: 'global' } satisfies FeedQuery);
  });
  app.get('/api/v1/search/posts', async (request) => {
    const query = parse(searchQuery, request.query);
    limitRefresh(request, query.forceRefresh);
    return options.feed.getPosts({ ...query, source: 'keyword' } satisfies FeedQuery);
  });
  app.get('/api/v1/hot/trends', async (request) => {
    const query = parse(trendsQuery, request.query);
    limitRefresh(request, query.forceRefresh);
    return options.feed.getTrends(query.woeid, query.forceRefresh);
  });

  app.get('/api/v1/keywords', async () => ({ keywords: await options.keywords.list(options.mode), pollingEnabled: Boolean(options.scheduler) }));
  app.post('/api/v1/keywords', async (request, reply) => {
    const body = parse(keywordBody, request.body);
    const keyword = await options.keywords.create(body, options.mode);
    return reply.code(201).send({ keyword, pollingEnabled: Boolean(options.scheduler) });
  });
  app.put('/api/v1/keywords/:id', async request => {
    const { id } = parse(z.object({ id: z.string().uuid() }), request.params);
    const body = parse(keywordBody.partial().refine(value => Object.keys(value).length > 0), request.body);
    const keyword = await options.keywords.update(id, body, options.mode);
    if (!keyword) throw new DomainError('NOT_FOUND', 404, '监控关键词不存在');
    return { keyword, pollingEnabled: Boolean(options.scheduler) };
  });
  app.delete('/api/v1/keywords/:id', async (request, reply) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), request.params);
    if (!await options.keywords.delete(id, options.mode)) throw new DomainError('NOT_FOUND', 404, '监控关键词不存在');
    return reply.code(204).send();
  });

  app.post('/api/v1/posts/publish', async (request, reply) => {
    const body = parse(publishBody, request.body);
    if (body.scheduledAt && options.scheduler) {
      const result = await options.scheduler.schedule({ ...body, scheduledAt: body.scheduledAt });
      return reply.code(201).send({ ...result, mode: options.mode });
    }
    if (body.scheduledAt || ((body.mediaIds?.length ?? 0) > 0 && !options.media)) {
      throw new DomainError('NOT_IMPLEMENTED', 501, '此服务实例未配置调度或媒体存储。');
    }
    const task = await options.publish.publish({ content: body.content, idempotencyKey: body.idempotencyKey, allowUrl: body.allowUrl, splitUrlToReply: body.splitUrlToReply, mediaIds: body.mediaIds, mediaVersions: body.mediaVersions });
    return reply.code(task.status === 'published' ? 200 : 202).send({ task, mode: options.mode });
  });
  app.get('/api/v1/posts/tasks', async () => ({ tasks: await options.tasks.list(options.mode), mode: options.mode }));
  if (!options.media) app.post('/api/v1/media/upload', async () => {
    throw new DomainError('NOT_IMPLEMENTED', 501, '此服务实例未配置媒体存储。');
  });

  app.get('/api/v1/billing/summary', async (request) => {
    const { month } = parse(monthQuery, request.query);
    const summary = await options.budget.summary(month);
    const records = await options.budget.records(summary.month);
    const budgetMicros = options.budget.monthlyLimitMicros;
    const committedMicros = summary.spentMicros + summary.reservedMicros;
    const usedPercent = budgetMicros > 0 ? committedMicros / budgetMicros * 100 : 100;
    const requests = summary.requests + summary.cacheHits;
    const daily = new Map<string, { date: string; readMicros: number; writeMicros: number; reservedMicros: number }>();
    for (const record of records) {
      const date = record.createdAt.slice(0, 10);
      const day = daily.get(date) ?? { date, readMicros: 0, writeMicros: 0, reservedMicros: 0 };
      if (record.status === 'reserved') day.reservedMicros += record.reservedMicros;
      if (record.status === 'charged' || record.status === 'uncertain') {
        if (record.kind === 'write') day.writeMicros += record.costMicros;
        else day.readMicros += record.costMicros;
      }
      daily.set(date, day);
    }
    return {
      ...summary,
      budgetMicros,
      remainingMicros: Math.max(0, budgetMicros - committedMicros),
      usedPercent,
      watermark: usedPercent >= 100 ? 'exhausted' : usedPercent >= 70 ? 'warning' : 'normal',
      estimatedCostUsd: summary.spentMicros / 1_000_000,
      reservedCostUsd: summary.reservedMicros / 1_000_000,
      readCostUsd: summary.readMicros / 1_000_000,
      writeCostUsd: summary.writeMicros / 1_000_000,
      cacheHitRate: requests > 0 ? summary.cacheHits / requests : 0,
      daily: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)),
      mode: options.mode,
    };
  });
  app.get('/api/v1/billing/usage', async (request) => {
    const { month } = parse(monthQuery, request.query);
    return { records: await options.budget.records(month), mode: options.mode };
  });
  if (!options.credentials) app.post('/api/v1/settings/test-connection', async (request) => {
    const body = parse(z.object({ provider: z.enum(['twitterapi_io', 'x_official']) }).strict(), request.body);
    if (options.mode === 'live') throw new DomainError('NOT_IMPLEMENTED', 501, '此服务实例未配置连接测试服务。');
    return { provider: body.provider, mode: 'mock', connected: false, message: '当前使用本地 Mock，未验证真实凭据' };
  });

  return app;
}
