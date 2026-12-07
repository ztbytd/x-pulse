import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DomainError } from '@x-pulse/core';
import type { AutomationService } from '@x-pulse/scheduler';
import type { AutomationGateway, ContentSettingsService } from '@x-pulse/gateway';

export interface AutomationRouteOptions {
  service: AutomationService;
  settings: Pick<ContentSettingsService, 'getAi' | 'getSearch' | 'saveAi' | 'saveSearch' | 'clearAi' | 'clearSearch' | 'masterKeyConfigured'>;
  gateway: Pick<AutomationGateway, 'models' | 'testAi' | 'testSearch'>;
}
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const lines = (max = 100, length = 120) => z.array(z.string().trim().min(1).max(length)).max(max);
const planSchema = z.object({
  name: z.string().trim().min(1).max(80), keywords: lines(30), prompt: z.string().trim().max(6000), enabled: z.boolean().default(false),
  dailyCount: z.number().int().min(1).max(20), timezone: z.string().min(1).max(80), startDate: date, endDate: date.nullable(),
  scheduleMode: z.enum(['fixed', 'interval', 'random']), fixedTimes: z.array(time).max(20),
  windowStart: time, windowEnd: time, intervalMinutes: z.number().int().min(1).max(1440), minIntervalMinutes: z.number().int().min(1).max(1440),
  language: z.string().trim().min(1).max(32), maxWeightedLength: z.number().int().min(40).max(280), allowLinks: z.boolean(), hashtags: lines(5, 41),
  forbiddenWords: lines(200, 100), excludedKeywords: lines(100), forbiddenTopics: lines(50, 200), runMode: z.enum(['publish', 'draft', 'review']), recency: z.enum(['day', 'week', 'month', 'any']),
  useXHotPosts: z.boolean().default(false), hotPostWindowHours: z.union([z.literal(24), z.literal(168)]).default(24),
  hotPostMinLikes: z.number().int().min(0).max(1_000_000_000).default(100), hotPostMinViews: z.number().int().min(0).max(1_000_000_000).default(1000),
}).strict();
const idSchema = z.object({ id: z.string().uuid() }).strict();
const provider = z.enum(['deepseek', 'tavily', 'exa', 'brave']);
const price = z.number().int().min(1).max(1_000_000_000);
const apiKey = z.string().max(4096).optional();
const aiSchema = z.object({
  baseUrl: z.string().min(1).max(2048), model: z.string().trim().max(256), systemPrompt: z.string().trim().min(1).max(16000),
  temperature: z.number().min(0).max(2), maxOutputTokens: z.number().int().min(128).max(8192), estimatedCostMicros: price, apiKey,
}).strict();
const searchSchema = z.object({ provider, maxResults: z.number().int().min(1).max(10), baseUrl: z.string().min(1).max(2048), estimatedCostMicros: price, apiKey }).strict();
function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new DomainError('VALIDATION_ERROR', 422, result.error.issues.map(issue => `${issue.path.join('.') || 'request'}: ${issue.message}`).join('; '));
  return result.data;
}

export function registerAutomationRoutes(app: FastifyInstance, options: AutomationRouteOptions): void {
  const { service, settings, gateway } = options;
  const tests = new Map<string, { start: number; count: number }>();
  function limitTest(request: FastifyRequest) {
    const now = Date.now();
    for (const [key, row] of tests) if (now - row.start >= 60_000) tests.delete(key);
    const row = tests.get(request.ip) ?? { start: now, count: 0 };
    if (row.count >= 6 || (!tests.has(request.ip) && tests.size >= 1000)) throw new DomainError('RATE_LIMITED', 429, '测试请求较多，请稍后重试。');
    row.count++; tests.set(request.ip, row);
  }
  const aiResponse = async () => ({ settings: await settings.getAi(), masterKeyConfigured: settings.masterKeyConfigured });
  const searchResponse = async () => ({ settings: await settings.getSearch(), masterKeyConfigured: settings.masterKeyConfigured });
  app.get('/api/v1/settings/ai', aiResponse);
  app.put('/api/v1/settings/ai', async request => { await settings.saveAi(parse(aiSchema, request.body)); return aiResponse(); });
  app.delete('/api/v1/settings/ai', async request => { parse(z.object({ confirm: z.literal(true) }).strict(), request.body); await settings.clearAi(); return aiResponse(); });
  app.get('/api/v1/settings/ai/models', async request => { limitTest(request); return { models: await gateway.models() }; });
  app.post('/api/v1/settings/ai/test', async request => { parse(z.object({}).strict(), request.body); limitTest(request); return gateway.testAi(); });
  app.get('/api/v1/settings/search', searchResponse);
  app.put('/api/v1/settings/search', async request => { await settings.saveSearch(parse(searchSchema, request.body)); return searchResponse(); });
  app.delete('/api/v1/settings/search/:provider', async request => { const params = parse(z.object({ provider }).strict(), request.params); parse(z.object({ confirm: z.literal(true) }).strict(), request.body); await settings.clearSearch(params.provider); return searchResponse(); });
  app.post('/api/v1/settings/search/test', async request => { const input = parse(z.object({ query: z.string().trim().min(1).max(128) }).strict(), request.body); limitTest(request); return gateway.testSearch(input.query); });
  app.get('/api/v1/automation/plans', async () => ({ plans: await service.listPlans() }));
  app.post('/api/v1/automation/plans', async (request, reply) => reply.code(201).send({ plan: await service.savePlan(parse(planSchema, request.body)) }));
  app.put('/api/v1/automation/plans/:id', async request => { const { id } = parse(idSchema, request.params); return { plan: await service.savePlan(parse(planSchema, request.body), id) }; });
  app.delete('/api/v1/automation/plans/:id', async request => { const { id } = parse(idSchema, request.params); return { plan: await service.archivePlan(id) }; });
  app.get('/api/v1/automation/runs', async request => {
    const query = parse(z.object({ planId: z.string().uuid().optional(), day: date.optional(), limit: z.coerce.number().int().min(1).max(500).optional() }).strict(), request.query);
    return { runs: await service.listRuns(query) };
  });
  app.post('/api/v1/automation/plans/:id/preview-day', async request => { const { id } = parse(idSchema, request.params); const { day } = parse(z.object({ day: date.optional() }).strict(), request.body); return { runs: await service.ensureDay(id, day) }; });
  app.post('/api/v1/automation/plans/:id/generate-day', async request => { const { id } = parse(idSchema, request.params); const { day } = parse(z.object({ day: date.optional() }).strict(), request.body); limitTest(request); return { runs: await service.generateDay(id, day) }; });
  app.post('/api/v1/automation/plans/:id/trial', async request => { const { id } = parse(idSchema, request.params); parse(z.object({}).strict(), request.body); limitTest(request); return { run: await service.trial(id) }; });
  app.post('/api/v1/automation/runs/:id/approve', async request => { const { id } = parse(idSchema, request.params); const input = parse(z.object({ content: z.string().max(10000).optional(), scheduledAt: z.string().datetime({ offset: true }).optional() }).strict(), request.body); return service.approveRun(id, input); });
  app.post('/api/v1/automation/runs/:id/skip', async request => { const { id } = parse(idSchema, request.params); parse(z.object({}).strict(), request.body); return { run: await service.skipRun(id) }; });
  app.patch('/api/v1/automation/runs/:id', async request => { const { id } = parse(idSchema, request.params); const { scheduledAt } = parse(z.object({ scheduledAt: z.string().datetime({ offset: true }) }).strict(), request.body); return { run: await service.rescheduleRun(id, scheduledAt) }; });
}
