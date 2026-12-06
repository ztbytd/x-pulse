import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DomainError } from '@x-pulse/core';
import type { XOAuth2Service } from '@x-pulse/gateway';

export interface OAuthRouteOptions {
  service: Pick<XOAuth2Service, 'status' | 'saveClient' | 'clear' | 'start' | 'complete' | 'hasClient'>;
  browserBinding(request: FastifyRequest, allowCallback?: boolean): Promise<string>;
}

const clientSchema = z.object({
  clientId: z.string().min(8).max(4096).regex(/^\S+$/),
  clientSecret: z.string().min(8).max(4096).regex(/^\S+$/),
}).strict();
const callbackSchema = z.object({
  state: z.string().min(16).max(512).regex(/^[A-Za-z0-9_-]+$/),
  code: z.string().min(1).max(8192).optional(),
  error: z.string().min(1).max(128).optional(),
}).strict().refine(value => Boolean(value.code) !== Boolean(value.error));

export function registerOAuthRoutes(app: FastifyInstance, options: OAuthRouteOptions): void {
  app.get('/api/v1/settings/oauth/x', async () => options.service.status());
  app.put('/api/v1/settings/oauth/x', async request => {
    const parsed = clientSchema.safeParse(request.body);
    if (!parsed.success) throw new DomainError('INVALID_CREDENTIALS_INPUT', 422, '请填写完整的 Client ID 和 Client Secret。');
    return options.service.saveClient(parsed.data);
  });
  app.delete('/api/v1/settings/oauth/x', async request => {
    if (!z.object({ confirm: z.literal(true) }).strict().safeParse(request.body).success) {
      throw new DomainError('INVALID_CREDENTIALS_INPUT', 422, '请确认清除 X OAuth 2.0 配置。');
    }
    return options.service.clear();
  });
  app.post('/api/v1/settings/oauth/x/start', async request => {
    // This flow is deliberately bound to the verified browser session, even if
    // a request also presents a valid automation Bearer credential.
    const binding = await options.browserBinding(request);
    return options.service.start(binding);
  });
  app.get('/api/v1/oauth/x/callback', async (request, reply) => {
    reply.header('Referrer-Policy', 'no-referrer');
    const binding = await options.browserBinding(request, true);
    const parsed = callbackSchema.safeParse(request.query);
    if (!parsed.success) throw new DomainError('OAUTH2_CALLBACK_INVALID', 400, '授权回调参数无效，请从设置页重新连接 X。');
    await options.service.complete({ ...parsed.data, binding });
    return { success: true };
  });
}
