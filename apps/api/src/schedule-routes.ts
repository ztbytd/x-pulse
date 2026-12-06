import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DomainError, type Mode } from '@x-pulse/core';
import type { SchedulerService } from '@x-pulse/scheduler';

const scheduleBody = z.object({
  content: z.string().max(10_000),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/),
  allowUrl: z.boolean().default(false), splitUrlToReply: z.boolean().default(false),
  mediaIds: z.array(z.string().uuid()).max(4).refine(ids => new Set(ids).size === ids.length).default([]),
  mediaVersions: z.array(z.number().int().positive()).max(4).optional(),
  scheduledAt: z.string().datetime({ offset: true }),
}).strict();
function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new DomainError('VALIDATION_ERROR', 400, result.error.issues.map(issue => `${issue.path.join('.') || 'request'}: ${issue.message}`).join('; '));
  return result.data;
}
export function registerScheduleRoutes(app: FastifyInstance, options: { service: SchedulerService; mode: Mode }): void {
  app.get('/api/v1/posts/scheduled', async () => ({ scheduled: await options.service.list(), mode: options.mode }));
  app.post('/api/v1/posts/schedule', async (request, reply) => {
    const input = parse(scheduleBody, request.body);
    const result = await options.service.schedule(input);
    return reply.code(201).send({ ...result, mode: options.mode });
  });
  app.delete('/api/v1/posts/scheduled/:id', async request => {
    const { id } = parse(z.object({ id: z.string().uuid() }).strict(), request.params);
    return { scheduled: await options.service.cancel(id), mode: options.mode };
  });
}
