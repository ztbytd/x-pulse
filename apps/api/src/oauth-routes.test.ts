import { hashSync } from 'bcryptjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BudgetGuard, CredentialVault, FeedService, PublishService, MemoryCache, MemoryLedger, MemorySnapshots,
  MemoryTasks, MemoryKeywords, MemorySecrets, MockReadAdapter, MockWriteAdapter,
} from '@x-pulse/core';
import { XOAuth2Service } from '@x-pulse/gateway';
import { buildApp } from './app.js';

const origin = 'http://localhost:3000';
const redirectUri = `${origin}/oauth/x/callback`;
const scopes = 'tweet.read tweet.write users.read offline.access media.write';
const running: ReturnType<typeof buildApp>[] = [];
afterEach(async () => { await Promise.all(running.splice(0).map(app => app.close())); });

function setup() {
  const cache = new MemoryCache();
  const store = new MemorySecrets();
  const fetcher = vi.fn(async () => new Response(JSON.stringify({
    access_token: 'test-oauth-access-token-sensitive', refresh_token: 'test-oauth-refresh-token-sensitive',
    token_type: 'bearer', expires_in: 7200, scope: scopes,
  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  const service = new XOAuth2Service({ store, cache, masterKey: 'ab'.repeat(32), redirectUri, fetcher });
  const vault = new CredentialVault({ store, masterKey: 'ab'.repeat(32), fallback: {
    x_official: { appKey: 'legacy-app-key', appSecret: 'legacy-app-secret', accessToken: 'legacy-access-token', accessSecret: 'legacy-access-secret' },
  } });
  const budget = new BudgetGuard(new MemoryLedger(), { monthlyLimitMicros: 10_000_000 });
  const feed = new FeedService({ reader: new MockReadAdapter(), cache, snapshots: new MemorySnapshots(), budget, cacheTtlSeconds: 900 });
  const tasks = new MemoryTasks();
  const app = buildApp({
    feed, publish: new PublishService({ writer: new MockWriteAdapter(), tasks, cache, budget }),
    tasks, keywords: new MemoryKeywords(), budget, mode: 'mock', adminToken: 'oauth-test-machine-token', authCache: cache,
    auth: { username: 'owner', passwordHash: hashSync('test-password', 4), sessionSecret: 'oauth-api-session-secret-'.repeat(2), secureCookies: false, allowedOrigins: [origin], demoAvailable: false },
    credentials: { vault, budget, mode: 'mock', tester: { ensureReady: async () => {}, maxCostMicros: () => 1, test: async () => ({}) } },
    xOAuth2: service,
  });
  running.push(app);
  return { app, service, fetcher, store, budget };
}

async function login(app: ReturnType<typeof buildApp>) {
  const response = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin }, payload: { username: 'owner', password: 'test-password' } });
  expect(response.statusCode).toBe(200);
  return String(response.headers['set-cookie']).split(';')[0]!;
}

async function save(app: ReturnType<typeof buildApp>, cookie: string) {
  const response = await app.inject({ method: 'PUT', url: '/api/v1/settings/oauth/x', headers: { cookie, origin }, payload: { clientId: 'test-client-12345678', clientSecret: 'test-client-secret-sensitive' } });
  expect(response.statusCode).toBe(200);
  return response;
}

async function start(app: ReturnType<typeof buildApp>, cookie: string) {
  const response = await app.inject({ method: 'POST', url: '/api/v1/settings/oauth/x/start', headers: { cookie, origin } });
  expect(response.statusCode).toBe(200);
  return new URL(response.json().authorizationUrl).searchParams.get('state')!;
}

describe('X OAuth 2.0 browser routes', () => {
  it('requires login, trusted Origin, and explicit clear confirmation without exposing credentials', async () => {
    const { app, fetcher } = setup();
    expect((await app.inject('/api/v1/settings/oauth/x')).statusCode).toBe(401);
    const cookie = await login(app);
    const payload = { clientId: 'test-client-12345678', clientSecret: 'test-client-secret-sensitive' };
    for (const headers of [{ cookie }, { cookie, origin: 'https://untrusted.example' }, { cookie, origin, 'sec-fetch-site': 'cross-site' }]) {
      expect((await app.inject({ method: 'PUT', url: '/api/v1/settings/oauth/x', headers, payload })).statusCode).toBe(403);
    }
    const saved = await save(app, cookie);
    expect(saved.json()).toMatchObject({ available: true, clientConfigured: true, authorized: false, redirectUri });
    expect(saved.body).not.toContain(payload.clientSecret);
    expect(saved.body).not.toContain(payload.clientId);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/settings/oauth/x', headers: { cookie, origin }, payload: {} })).statusCode).toBe(422);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/settings/oauth/x', headers: { cookie, origin }, payload: { confirm: true } })).statusCode).toBe(200);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('binds start to a verified browser cookie even when a machine Bearer token is supplied', async () => {
    const { app, fetcher } = setup();
    const cookie = await login(app);
    await save(app, cookie);
    const machine = { authorization: 'Bearer oauth-test-machine-token' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/settings/oauth/x/start', headers: { ...machine, origin } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/v1/settings/oauth/x/start', headers: { ...machine, cookie, origin: 'https://untrusted.example' } })).statusCode).toBe(403);
    const state = await start(app, cookie);
    expect(state).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('accepts only the exact authenticated cross-site callback and rejects replay without publishing or spending', async () => {
    const { app, fetcher, budget } = setup();
    const cookie = await login(app);
    await save(app, cookie);
    const state = await start(app, cookie);
    const url = `/api/v1/oauth/x/callback?state=${state}&code=authorization-code-sensitive`;
    const before = await budget.summary();
    const response = await app.inject({ url, headers: { cookie, 'sec-fetch-site': 'cross-site' } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((await app.inject({ url, headers: { cookie, 'sec-fetch-site': 'cross-site' } })).statusCode).toBeGreaterThanOrEqual(400);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((await app.inject({ url: '/api/v1/settings/oauth/x', headers: { cookie } })).json()).toMatchObject({ clientConfigured: true, authorized: true });
    expect((await app.inject({ url: '/api/v1/posts/tasks', headers: { cookie } })).json().tasks).toEqual([]);
    expect(await budget.summary()).toEqual(before);
    expect((await app.inject({ url: '/api/v1/hot/posts', headers: { cookie, 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/v1/settings/oauth/x', headers: { cookie, 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(403);
  });

  it('rejects missing or other browser sessions before a token exchange and leaves other API protections intact', async () => {
    const { app, fetcher } = setup();
    const cookie = await login(app);
    await save(app, cookie);
    const state = await start(app, cookie);
    const url = `/api/v1/oauth/x/callback?state=${state}&code=authorization-code-sensitive`;
    expect((await app.inject({ url, headers: { 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(401);
    expect((await app.inject({ url, headers: { authorization: 'Bearer oauth-test-machine-token' } })).statusCode).toBe(401);
    const other = await login(app);
    const response = await app.inject({ url, headers: { cookie: other, 'sec-fetch-site': 'cross-site' } });
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(response.json().error.code).toBe('OAUTH2_STATE_INVALID');
    expect(fetcher).not.toHaveBeenCalled();
    expect((await app.inject({ url: '/api/v1/oauth/x/callback/extra', headers: { cookie, 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(403);
  });

  it('handles declined and malformed callbacks with safe errors and no token exchange', async () => {
    const { app, fetcher } = setup();
    const cookie = await login(app);
    await save(app, cookie);
    const state = await start(app, cookie);
    const denied = await app.inject({ url: `/api/v1/oauth/x/callback?state=${state}&error=access_denied`, headers: { cookie, 'sec-fetch-site': 'cross-site' } });
    expect(denied.json().error.code).toBe('OAUTH2_DENIED');
    for (const query of ['code=secret-code', 'state=short&code=secret-code', `state=${state}&code=secret-code&error=access_denied`, `state=${state}&code=one&code=two`]) {
      const response = await app.inject({ url: `/api/v1/oauth/x/callback?${query}`, headers: { cookie } });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('OAUTH2_CALLBACK_INVALID');
      expect(response.body).not.toContain('secret-code');
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses OAuth 2.0 readiness after saving or clearing a client rather than silently falling back to legacy keys', async () => {
    const { app } = setup();
    const cookie = await login(app);
    const readSettings = async () => (await app.inject({ url: '/api/v1/settings', headers: { cookie } })).json();
    expect((await readSettings()).credentialsConfigured.x_official).toBe(true);
    await save(app, cookie);
    expect((await readSettings()).credentialsConfigured.x_official).toBe(false);
    const state = await start(app, cookie);
    expect((await app.inject({ url: `/api/v1/oauth/x/callback?state=${state}&code=authorization-code-sensitive`, headers: { cookie } })).statusCode).toBe(200);
    expect((await readSettings()).credentialsConfigured.x_official).toBe(true);
    await app.inject({ method: 'DELETE', url: '/api/v1/settings/oauth/x', headers: { cookie, origin }, payload: { confirm: true } });
    expect((await readSettings()).credentialsConfigured.x_official).toBe(false);
  });
});
