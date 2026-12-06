import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { BudgetGuard, DomainError, FeedService, MemoryCache, MemoryKeywords, MemoryLedger, MemoryScheduledPosts, MemorySnapshots, MemoryTasks, MockReadAdapter, MockWriteAdapter, PublishService } from '@x-pulse/core';
import { MemoryScheduler, SchedulerService } from '@x-pulse/scheduler';
import { registerScheduleRoutes } from './schedule-routes.js';

const apps: ReturnType<typeof Fastify>[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map(app => app.close())); });
function setup() {
  const app = Fastify(); apps.push(app);
  app.setErrorHandler((error, _request, reply) => error instanceof DomainError ? reply.code(error.statusCode).send({ error: { code: error.code } }) : reply.code(500).send({ error: { code: 'INTERNAL_ERROR' } }));
  const cache = new MemoryCache(); const budget = new BudgetGuard(new MemoryLedger(), { monthlyLimitMicros: 1_000_000 });
  const feed = new FeedService({ reader: new MockReadAdapter(), cache, budget, snapshots: new MemorySnapshots(), cacheTtlSeconds: 900 });
  const publish = new PublishService({ writer: new MockWriteAdapter(), cache, tasks: new MemoryTasks(), budget });
  const service = new SchedulerService({ store: new MemoryScheduledPosts(), cache, budget, feed, publish, keywords: new MemoryKeywords(), mode: 'mock' });
  new MemoryScheduler(service);
  registerScheduleRoutes(app, { service, mode: 'mock' });
  return { app, service };
}

describe('schedule API', () => {
  it('persists, lists and cancels a future job', async () => {
    const { app } = setup();
    const payload = { content: 'Scheduled fixture', idempotencyKey: randomUUID(), scheduledAt: new Date(Date.now() + 60_000).toISOString() };
    const created = await app.inject({ method: 'POST', url: '/api/v1/posts/schedule', payload });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ mode: 'mock', queued: true, scheduled: { content: payload.content, status: 'scheduled', mediaIds: [], mediaVersions: [] } });
    const repeated = await app.inject({ method: 'POST', url: '/api/v1/posts/schedule', payload });
    expect(repeated.json().scheduled.id).toBe(created.json().scheduled.id);
    expect((await app.inject('/api/v1/posts/scheduled')).json().scheduled).toHaveLength(1);
    const cancelled = await app.inject({ method: 'DELETE', url: `/api/v1/posts/scheduled/${created.json().scheduled.id}` });
    expect(cancelled.json().scheduled.status).toBe('cancelled');
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/posts/scheduled/${created.json().scheduled.id}` })).statusCode).toBe(409);
  });
  it('validates dates, idempotency and media before persistence', async () => {
    const { app } = setup();
    const body = { content: 'fixture', idempotencyKey: randomUUID(), scheduledAt: new Date(Date.now() + 60_000).toISOString() };
    for (const payload of [{ ...body, scheduledAt: 'invalid' }, { ...body, scheduledAt: '2026-12-06' }, { ...body, idempotencyKey: 'bad' }, { ...body, mediaIds: ['invalid-media'] }, { ...body, allowUrl: 'false' }]) {
      expect((await app.inject({ method: 'POST', url: '/api/v1/posts/schedule', payload })).statusCode).toBe(400);
    }
    expect((await app.inject({ method: 'POST', url: '/api/v1/posts/schedule', payload: { ...body, scheduledAt: new Date(Date.now() - 1000).toISOString() } })).statusCode).toBe(422);
    expect((await app.inject('/api/v1/posts/scheduled')).json().scheduled).toEqual([]);
  });
  it('does not silently accept different content with a scheduling key', async () => {
    const { app } = setup();
    const payload = { content: 'Original', idempotencyKey: randomUUID(), scheduledAt: new Date(Date.now() + 60_000).toISOString() };
    await app.inject({ method: 'POST', url: '/api/v1/posts/schedule', payload });
    expect((await app.inject({ method: 'POST', url: '/api/v1/posts/schedule', payload: { ...payload, content: 'Changed' } })).statusCode).toBe(409);
  });
});
