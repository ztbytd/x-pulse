import Fastify from 'fastify';
import { hashSync } from 'bcryptjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BudgetGuard, CredentialVault, DomainError, MemoryCache, MemoryLedger, MemorySecrets, type Mode } from '@x-pulse/core';
import { registerAuth } from './auth.js';
import { registerCredentialRoutes, type CredentialConnectionTester } from './credential-routes.js';

const origin = 'http://localhost:3000';
const running: ReturnType<typeof Fastify>[] = [];
afterEach(async () => { await Promise.all(running.splice(0).map(app => app.close())); });
const machine = { authorization: 'Bearer credential-tests' };
const secret = 'sensitive-provider-key-1234';

function setup(options: { mode?: Mode; masterKey?: string | null; budgetMicros?: number; tester?: CredentialConnectionTester; fallback?: boolean } = {}) {
  const app = Fastify();
  const cache = new MemoryCache();
  registerAuth(app, { mode: options.mode ?? 'mock', adminToken: 'credential-tests', cache, config: {
    username: 'owner', passwordHash: hashSync('test-password', 4), sessionSecret: 'credential-session-secret-'.repeat(2), secureCookies: false, allowedOrigins: [origin], demoAvailable: false,
  } });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof DomainError) return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: '服务暂时不可用' } });
  });
  const store = new MemorySecrets();
  const vault = new CredentialVault({ store, masterKey: options.masterKey === null ? undefined : options.masterKey ?? 'ab'.repeat(32), fallback: options.fallback ? { twitterapi_io: { apiKey: 'environment-provider-key-1234' } } : undefined });
  const budget = new BudgetGuard(new MemoryLedger(), { monthlyLimitMicros: options.budgetMicros ?? 1000 });
  const tester = options.tester ?? { ensureReady: vi.fn(async provider => { await vault.require(provider); }), maxCostMicros: () => 50, test: vi.fn(async () => ({ handle: 'connected_user' })) } satisfies CredentialConnectionTester;
  registerCredentialRoutes(app, { vault, budget, mode: options.mode ?? 'mock', tester });
  running.push(app);
  return { app, vault, store, budget, tester };
}

describe('credential settings boundary', () => {
  it('requires administrator auth and a trusted Origin for cookie updates', async () => {
    const { app } = setup();
    expect((await app.inject('/api/v1/settings/credentials')).statusCode).toBe(401);
    const logged = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin }, payload: { username: 'owner', password: 'test-password' } });
    expect(logged.statusCode).toBe(200);
    const cookie = String(logged.headers['set-cookie']).split(';')[0]!;
    const body = { credentials: { apiKey: secret } };
    expect((await app.inject({ method: 'PUT', url: '/api/v1/settings/credentials/twitterapi_io', headers: { cookie }, payload: body })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url: '/api/v1/settings/credentials/twitterapi_io', headers: { cookie, origin }, payload: body })).statusCode).toBe(200);
  });
  it('saves encrypted values but never returns plaintext or ciphertext', async () => {
    const { app, store } = setup();
    const saved = await app.inject({ method: 'PUT', url: '/api/v1/settings/credentials/twitterapi_io', headers: machine, payload: { credentials: { apiKey: secret } } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().status).toMatchObject({ configured: true, source: 'encrypted', fields: { apiKey: { configured: true, suffix: '1234' } } });
    const raw = (await store.get('twitterapi_io'))!;
    const status = await app.inject({ url: '/api/v1/settings/credentials', headers: machine });
    for (const response of [saved, status]) { expect(response.body).not.toContain(secret); expect(response.body).not.toContain(raw); expect(response.body).not.toContain('ab'.repeat(32)); }
    expect(raw).not.toContain(secret);
  });
  it('rejects missing keys, masked values and partial provider updates', async () => {
    const missing = setup({ masterKey: null });
    const response = await missing.app.inject({ method: 'PUT', url: '/api/v1/settings/credentials/twitterapi_io', headers: machine, payload: { credentials: { apiKey: secret } } });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('MASTER_KEY_REQUIRED');
    const { app } = setup();
    for (const [provider, credentials] of [['twitterapi_io', { apiKey: '****1234' }], ['x_official', { appKey: secret }]] as const) {
      expect((await app.inject({ method: 'PUT', url: `/api/v1/settings/credentials/${provider}`, headers: machine, payload: { credentials } })).statusCode).toBe(422);
    }
  });
  it('requires explicit clear confirmation and disables environment fallback', async () => {
    const { app, vault } = setup({ fallback: true });
    expect((await vault.status('twitterapi_io')).source).toBe('environment');
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/settings/credentials/twitterapi_io', headers: machine })).statusCode).toBe(422);
    const cleared = await app.inject({ method: 'DELETE', url: '/api/v1/settings/credentials/twitterapi_io', headers: machine, payload: { confirm: true } });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().status).toMatchObject({ configured: false, source: 'disabled' });
    await expect(vault.require('twitterapi_io')).rejects.toMatchObject({ code: 'CREDENTIALS_UNAVAILABLE' });
  });
  it('labels Mock connection checks as unverified and does not call a real tester', async () => {
    const { app, tester, budget } = setup();
    const response = await app.inject({ method: 'POST', url: '/api/v1/settings/test-connection', headers: machine, payload: { provider: 'twitterapi_io' } });
    expect(response.json()).toMatchObject({ mode: 'mock', connected: false, verified: false, estimatedCostUsd: 0 });
    expect(tester.test).not.toHaveBeenCalled();
    expect((await budget.summary()).requests).toBe(0);
  });
  it('reserves and charges an explicit price for live verification', async () => {
    const { app, vault, budget } = setup({ mode: 'live' });
    await vault.save('twitterapi_io', { apiKey: secret });
    const response = await app.inject({ method: 'POST', url: '/api/v1/settings/test-connection', headers: machine, payload: { provider: 'twitterapi_io' } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ connected: true, verified: true, estimatedCostUsd: 0.00005 });
    expect((await budget.summary()).spentMicros).toBe(50);
  });
  it('rejects missing credentials or a blocked budget before a network call', async () => {
    const missing = setup({ mode: 'live' });
    expect((await missing.app.inject({ method: 'POST', url: '/api/v1/settings/test-connection', headers: machine, payload: { provider: 'twitterapi_io' } })).json().error.code).toBe('CREDENTIALS_UNAVAILABLE');
    expect(missing.tester.test).not.toHaveBeenCalled();
    expect((await missing.budget.summary()).requests).toBe(0);
    const blocked = setup({ mode: 'live', budgetMicros: 1, fallback: true });
    expect((await blocked.app.inject({ method: 'POST', url: '/api/v1/settings/test-connection', headers: machine, payload: { provider: 'twitterapi_io' } })).json().error.code).toBe('BUDGET_EXCEEDED');
    expect(blocked.tester.test).not.toHaveBeenCalled();
  });
  it('redacts upstream failures and conservatively retains the reserved cost', async () => {
    const tester: CredentialConnectionTester = { ensureReady: async () => {}, maxCostMicros: () => 50, test: vi.fn(async () => { throw new Error(`raw upstream ${secret}`); }) };
    const { app, budget } = setup({ mode: 'live', tester });
    const response = await app.inject({ method: 'POST', url: '/api/v1/settings/test-connection', headers: machine, payload: { provider: 'x_official' } });
    expect(response.statusCode).toBe(502);
    expect(response.body).not.toContain(secret);
    expect((await budget.records())[0]).toMatchObject({ status: 'uncertain', costMicros: 50 });
    expect(tester.test).toHaveBeenCalledTimes(1);
  });
  it('releases a reservation if credentials disappear before the actual call', async () => {
    const tester: CredentialConnectionTester = { ensureReady: async () => {}, maxCostMicros: () => 50, test: async () => { throw new DomainError('CREDENTIALS_UNAVAILABLE', 503, 'missing'); } };
    const { app, budget } = setup({ mode: 'live', tester });
    expect((await app.inject({ method: 'POST', url: '/api/v1/settings/test-connection', headers: machine, payload: { provider: 'x_official' } })).statusCode).toBe(503);
    expect((await budget.records())[0]).toMatchObject({ status: 'released', costMicros: 0 });
  });
});
