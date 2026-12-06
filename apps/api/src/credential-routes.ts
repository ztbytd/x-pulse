import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DomainError, type BudgetGuard, type CredentialProvider, type CredentialVault, type Mode } from '@x-pulse/core';

export interface CredentialConnectionTester {
  ensureReady(provider: CredentialProvider): Promise<void>;
  maxCostMicros(provider: CredentialProvider): number;
  test(provider: CredentialProvider): Promise<{ handle?: string }>;
}
export interface CredentialRouteOptions {
  vault: CredentialVault;
  budget: BudgetGuard;
  mode: Mode;
  tester: CredentialConnectionTester;
}
const providerSchema = z.object({ provider: z.enum(['twitterapi_io', 'x_official']) }).strict();
const saveSchema = z.object({ credentials: z.record(z.string(), z.string()) }).strict();
const clearSchema = z.object({ confirm: z.literal(true) }).strict();

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new DomainError('INVALID_CREDENTIALS_INPUT', 422, '凭据请求格式不正确，请检查服务名称、完整字段及确认选项。');
  return result.data;
}

export function registerCredentialRoutes(app: FastifyInstance, options: CredentialRouteOptions): void {
  app.get('/api/v1/settings/credentials', async () => ({ masterKeyConfigured: options.vault.masterKeyConfigured, providers: await options.vault.statuses() }));
  app.put('/api/v1/settings/credentials/:provider', async request => {
    const { provider } = parse(providerSchema, request.params);
    const { credentials } = parse(saveSchema, request.body);
    return { masterKeyConfigured: options.vault.masterKeyConfigured, status: await options.vault.save(provider, credentials) };
  });
  app.delete('/api/v1/settings/credentials/:provider', async request => {
    const { provider } = parse(providerSchema, request.params);
    parse(clearSchema, request.body);
    return { masterKeyConfigured: options.vault.masterKeyConfigured, status: await options.vault.clear(provider) };
  });
  app.post('/api/v1/settings/test-connection', async request => {
    const { provider } = parse(providerSchema, request.body);
    if (options.mode === 'mock') return { provider, mode: 'mock', connected: false, verified: false, estimatedCostUsd: 0, message: '当前为 Mock 模式，未向真实服务发起验证。' };
    await options.tester.ensureReady(provider);
    const maxCostMicros = options.tester.maxCostMicros(provider);
    if (!Number.isSafeInteger(maxCostMicros) || maxCostMicros <= 0) throw new DomainError('CONNECTION_PRICE_REQUIRED', 422, '请在服务端配置该服务的连接测试费率。');
    const reservation = await options.budget.reserve({ amountMicros: maxCostMicros, kind: 'read', provider, operationKey: `connection:${provider}:${randomUUID()}` });
    let result: { handle?: string };
    try {
      result = await options.tester.test(provider);
    } catch (error) {
      const preflight = error instanceof DomainError && ['CREDENTIALS_UNAVAILABLE', 'MASTER_KEY_REQUIRED', 'CREDENTIAL_DECRYPT_FAILED', 'CONNECTION_PRICE_REQUIRED'].includes(error.code);
      await options.budget.settle(reservation, { status: preflight ? 'released' : 'uncertain', costMicros: preflight ? 0 : maxCostMicros, itemsCount: 0 });
      if (preflight) throw error;
      throw new DomainError('CONNECTION_FAILED', 502, '服务连接未验证成功，请核对凭据、权限与供应商状态。');
    }
    await options.budget.settle(reservation, { status: 'charged', costMicros: maxCostMicros, itemsCount: 1, httpStatus: 200 });
    const handle = result.handle && /^[A-Za-z0-9_]{1,64}$/.test(result.handle) ? result.handle : undefined;
    return { provider, mode: options.mode, connected: true, verified: true, ...(handle ? { handle } : {}), estimatedCostUsd: maxCostMicros / 1_000_000, checkedAt: new Date().toISOString(), message: handle ? `已验证连接：@${handle}` : '读取服务连接已验证。' };
  });
}
