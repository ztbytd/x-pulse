import { randomUUID } from 'node:crypto';
import { hashSync } from 'bcryptjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BudgetGuard, FeedService, PublishService, MemoryCache, MemoryLedger, MemorySnapshots,
  MemoryTasks, MemoryKeywords, MockReadAdapter, MockWriteAdapter,
} from '@x-pulse/core';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createRuntime } from './runtime.js';
import { SESSION_COOKIE, type AuthConfig } from './auth.js';

const origin = 'http://localhost:3000';
const baseAuth: AuthConfig = {
  username: 'owner', passwordHash: hashSync('correct-password', 4), sessionSecret: 'session-test-secret-'.repeat(3),
  secureCookies: false, allowedOrigins: [origin], demoAvailable: false,
};
const running: ReturnType<typeof buildApp>[] = [];
afterEach(async () => { await Promise.all(running.splice(0).map(app => app.close())); });

function setup(options: { auth?: Partial<AuthConfig>; cache?: MemoryCache; adminToken?: string } = {}) {
  const cache = options.cache ?? new MemoryCache();
  const budget = new BudgetGuard(new MemoryLedger(), { monthlyLimitMicros: 10_000_000 });
  const reader = new MockReadAdapter();
  const feed = new FeedService({ reader, cache, snapshots: new MemorySnapshots(), budget, cacheTtlSeconds: 900 });
  const tasks = new MemoryTasks();
  const publish = new PublishService({ writer: new MockWriteAdapter(), tasks, cache, budget });
  const app = buildApp({ feed, publish, tasks, keywords: new MemoryKeywords(), budget, mode: 'mock', auth: { ...baseAuth, ...options.auth }, authCache: cache, adminToken: options.adminToken });
  running.push(app);
  return { app, cache, budget, reader };
}

async function login(app: ReturnType<typeof buildApp>) {
  const response = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin, 'sec-fetch-site': 'same-origin' }, payload: { username: 'owner', password: 'correct-password' } });
  expect(response.statusCode).toBe(200);
  return { response, cookie: String(response.headers['set-cookie']).split(';')[0]! };
}

describe('browser administrator sessions', () => {
  it('exposes session state and requires login for API data', async () => {
    const { app } = setup();
    const session = await app.inject('/api/v1/auth/session');
    expect(session.statusCode).toBe(200);
    expect(session.headers['cache-control']).toBe('no-store');
    expect(session.json()).toEqual({ authenticated: false, user: null, mode: 'mock', demoAvailable: false });
    expect((await app.inject('/api/v1/hot/posts')).statusCode).toBe(401);
    expect((await app.inject('/health')).statusCode).toBe(200);
  });

  it('sets an HttpOnly Lax session cookie and returns only the public identity', async () => {
    const { app } = setup();
    const { response, cookie } = await login(app);
    expect(response.json()).toEqual({ authenticated: true, user: { username: 'owner' }, mode: 'mock', demoAvailable: false });
    const header = String(response.headers['set-cookie']);
    for (const attribute of ['HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=43200']) expect(header).toContain(attribute);
    expect(header).not.toContain('Secure');
    expect((await app.inject({ url: '/api/v1/auth/session', headers: { cookie } })).json().authenticated).toBe(true);
    expect((await app.inject({ url: '/api/v1/hot/posts', headers: { cookie, 'sec-fetch-site': 'same-origin' } })).statusCode).toBe(200);
    const settings = await app.inject({ url: '/api/v1/settings', headers: { cookie } });
    expect(settings.statusCode).toBe(200);
    expect(settings.body).not.toContain(baseAuth.passwordHash);
    expect(settings.body).not.toContain(baseAuth.sessionSecret);
  });

  it('sets Secure when configured for HTTPS', async () => {
    const { app } = setup({ auth: { secureCookies: true } });
    expect(String((await login(app)).response.headers['set-cookie'])).toContain('Secure');
  });
  it('uses the configured subpath for both login and logout cookies and still revokes the session', async () => {
    const { app } = setup({ auth: { cookiePath: '/tools/x-pulse', secureCookies: true } });
    const { response, cookie } = await login(app);
    const attributes = (value: unknown) => String(value).split(';').map(part => part.trim());
    expect(attributes(response.headers['set-cookie'])).toContain('Path=/tools/x-pulse');
    expect(attributes(response.headers['set-cookie'])).not.toContain('Path=/');
    expect(attributes(response.headers['set-cookie'])).toContain('Secure');
    expect((await app.inject({ url: '/api/v1/auth/session', headers: { cookie } })).json().authenticated).toBe(true);
    const loggedOut = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie, origin } });
    expect(loggedOut.statusCode).toBe(200);
    expect(attributes(loggedOut.headers['set-cookie'])).toContain('Path=/tools/x-pulse');
    expect(attributes(loggedOut.headers['set-cookie'])).not.toContain('Path=/');
    expect(String(loggedOut.headers['set-cookie'])).toContain('Expires=Thu, 01 Jan 1970');
    expect((await app.inject({ url: '/api/v1/auth/session', headers: { cookie } })).json().authenticated).toBe(false);
  });

  it('rejects a tampered, expired, or wrong-mode cookie', async () => {
    const { app } = setup();
    await app.ready();
    const now = Math.floor(Date.now() / 1000);
    const expired = app.jwt.sign({ sub: 'owner', jti: randomUUID(), mode: 'mock', iss: 'x-pulse', aud: 'x-pulse-web', iat: now - 60, exp: now - 1 });
    const wrongMode = app.jwt.sign({ sub: 'owner', jti: randomUUID(), mode: 'live', iss: 'x-pulse', aud: 'x-pulse-web' }, { expiresIn: 3600 });
    for (const token of ['tampered-cookie', expired, wrongMode]) {
      expect((await app.inject({ url: '/api/v1/hot/posts', headers: { cookie: `${SESSION_COOKIE}=${token}` } })).statusCode).toBe(401);
    }
  });

  it('revokes a logged-out cookie across instances sharing the cache', async () => {
    const cache = new MemoryCache();
    const { app } = setup({ cache });
    const { cookie } = await login(app);
    const other = setup({ cache }).app;
    expect((await other.inject({ url: '/api/v1/hot/posts', headers: { cookie } })).statusCode).toBe(200);
    const logout = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie, origin } });
    expect(logout.statusCode).toBe(200);
    expect(logout.json().authenticated).toBe(false);
    expect(String(logout.headers['set-cookie'])).toContain('Expires=Thu, 01 Jan 1970');
    expect((await app.inject({ url: '/api/v1/hot/posts', headers: { cookie } })).statusCode).toBe(401);
    expect((await other.inject({ url: '/api/v1/hot/posts', headers: { cookie } })).statusCode).toBe(401);
  });

  it('requires a trusted Origin for login, logout, and cookie mutations', async () => {
    const { app } = setup();
    const payload = { username: 'owner', password: 'correct-password' };
    for (const headers of [{}, { origin: 'https://untrusted.example' }, { origin, 'sec-fetch-site': 'cross-site' }]) {
      expect((await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers, payload })).statusCode).toBe(403);
    }
    const { cookie } = await login(app);
    for (const headers of [{ cookie }, { cookie, origin: 'https://untrusted.example' }]) {
      expect((await app.inject({ method: 'POST', url: '/api/v1/keywords', headers, payload: { keyword: 'AI' } })).statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers })).statusCode).toBe(403);
    }
    expect((await app.inject({ method: 'POST', url: '/api/v1/keywords', headers: { cookie, origin }, payload: { keyword: 'AI' } })).statusCode).toBe(201);
  });

  it('rejects cross-site and untrusted same-site GET navigation before a paid refresh', async () => {
    const { app, reader } = setup();
    const { cookie } = await login(app);
    const read = vi.spyOn(reader, 'search');
    for (const headers of [
      { cookie, 'sec-fetch-site': 'cross-site' },
      { cookie, 'sec-fetch-site': 'same-site' },
      { cookie, 'sec-fetch-site': 'same-site', origin: 'http://untrusted.localhost:3000' },
      { cookie, origin: 'http://untrusted.localhost:3000' },
    ]) {
      expect((await app.inject({ url: '/api/v1/hot/posts?forceRefresh=true', headers })).statusCode).toBe(403);
    }
    expect(read).not.toHaveBeenCalled();
    expect((await app.inject({ url: '/api/v1/hot/posts?forceRefresh=true', headers: { cookie, 'sec-fetch-site': 'same-site', origin } })).statusCode).toBe(200);
  });

  it('preserves Bearer machine requests without a browser Origin', async () => {
    const { app } = setup({ adminToken: 'machine-token' });
    expect((await app.inject({ method: 'POST', url: '/api/v1/keywords', headers: { authorization: 'Bearer machine-token' }, payload: { keyword: 'Machine caller' } })).statusCode).toBe(201);
    expect((await app.inject({ url: '/api/v1/hot/posts', headers: { authorization: 'Bearer wrong' } })).statusCode).toBe(401);
  });

  it('returns generic credential errors and limits failed logins before bcrypt work can repeat indefinitely', async () => {
    const { app } = setup();
    const errors = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin }, payload: { username: attempt % 2 ? 'unknown-user' : 'owner', password: 'wrong-password' } });
      expect(response.statusCode).toBe(401);
      errors.push(response.json());
    }
    expect(errors.every(value => JSON.stringify(value) === JSON.stringify(errors[0]))).toBe(true);
    const limited = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin }, payload: { username: 'owner', password: 'correct-password' } });
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe('LOGIN_RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(800);
  });

  it('fails closed when session revocations cannot be checked', async () => {
    const { app, cache } = setup();
    const { cookie } = await login(app);
    vi.spyOn(cache, 'get').mockRejectedValue(new Error('cache-secret-error'));
    const response = await app.inject({ url: '/api/v1/hot/posts', headers: { cookie } });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('AUTH_UNAVAILABLE');
    expect(response.body).not.toContain('cache-secret-error');
  });

  it('starts normal local runtime with demo login and product capabilities', async () => {
    const runtime = await createRuntime(loadConfig({}));
    const app = buildApp(runtime);
    app.addHook('onClose', runtime.close);
    running.push(app);
    expect((await app.inject('/api/v1/hot/posts')).statusCode).toBe(401);
    expect((await app.inject('/api/v1/auth/session')).json().demoAvailable).toBe(true);
    const logged = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin }, payload: { username: 'admin', password: 'xpulse-demo' } });
    expect(logged.statusCode).toBe(200);
    const cookie = String(logged.headers['set-cookie']).split(';')[0]!;
    const settings = (await app.inject({ url: '/api/v1/settings', headers: { cookie } })).json();
    expect(settings).toMatchObject({ mode: 'mock', storageMode: 'memory', auth: { demoAvailable: true, cookieSecure: false }, pricing: { textCostMicros: 0, urlCostMicros: 0 }, capabilities: { drafts: true, bookmarks: true } });
    expect((await app.inject({ url: '/api/v1/preferences', headers: { cookie } })).statusCode).toBe(200);
  });
});
