import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { CredentialVault, MemoryCache, MemorySecrets } from '@x-pulse/core';
import { XOAuth2Service, X_OAUTH2_SCOPES } from './x-oauth2.js';
import { ManagedConnectionTester, ManagedWriteAdapter } from './managed.js';
import { XOfficialWriter } from './index.js';

const client = { clientId: 'client-id-123456', clientSecret: 'client-secret-!123456' };
const redirectUri = 'https://example.com/x-pulse/oauth/x/callback';
const binding = 'hashed-owner-session';
const pricing = { textCostMicros: 15000, urlCostMicros: 200000, mediaUploadCostMicros: 0, mediaMetadataCostMicros: 5000 };
function token(overrides: Record<string, unknown> = {}) {
  return { token_type: 'bearer', access_token: 'access-token-first', refresh_token: 'refresh-token-first', expires_in: 7200, scope: X_OAUTH2_SCOPES.join(' '), ...overrides };
}
function setup() {
  const store = new MemorySecrets();
  const cache = new MemoryCache();
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(token()));
  let instant = new Date('2026-12-06T01:00:00Z');
  const options = { store, cache, fetcher, masterKey: 'ab'.repeat(32), redirectUri, now: () => instant };
  const service = new XOAuth2Service(options);
  return { service, store, cache, fetcher, options, advance: (seconds: number) => { instant = new Date(instant.getTime() + seconds * 1000); } };
}
async function pending(service: XOAuth2Service) {
  const { authorizationUrl } = await service.start(binding);
  const url = new URL(authorizationUrl);
  return { url, state: url.searchParams.get('state')! };
}
async function authorize(service: XOAuth2Service) {
  await service.saveClient(client);
  const { state } = await pending(service);
  await service.complete({ state, code: 'single-use-auth-code', binding });
}

describe('X OAuth 2.0 user authorization', () => {
  it('uses encrypted credentials and PKCE S256 without exposing tokens in status or cache', async () => {
    const { service, store, cache, fetcher } = setup();
    const set = vi.spyOn(cache, 'set');
    expect(await service.hasClient()).toBe(false);
    expect(await service.status()).toMatchObject({ available: true, clientConfigured: false, authorized: false, redirectUri });
    await service.saveClient(client);
    const { state, url } = await pending(service);
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.origin + url.pathname).toBe('https://x.com/i/oauth2/authorize');
    expect(url.searchParams.get('redirect_uri')).toBe(redirectUri);
    expect(url.searchParams.get('scope')?.split(' ')).toEqual([...X_OAUTH2_SCOPES]);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.toString()).not.toContain(client.clientSecret);
    await service.complete({ state, code: 'single-use-auth-code', binding });
    const [endpoint, init] = fetcher.mock.calls[0]!;
    const body = new URLSearchParams(String(init?.body));
    const verifier = body.get('code_verifier')!;
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(url.searchParams.get('code_challenge'));
    expect(endpoint).toBe('https://api.x.com/2/oauth2/token');
    expect(init?.redirect).toBe('error');
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('redirect_uri')).toBe(redirectUri);
    expect(body.get('code')).toBe('single-use-auth-code');
    const auth = new Headers(init?.headers).get('authorization')!;
    expect(Buffer.from(auth.slice(6), 'base64').toString()).toBe('client-id-123456:client-secret-%21123456');
    const encrypted = await store.get('x_oauth2');
    expect(encrypted).not.toContain(client.clientId);
    expect(encrypted).not.toContain(client.clientSecret);
    expect(encrypted).not.toContain('access-token-first');
    expect(JSON.stringify(set.mock.calls)).not.toContain(verifier);
    expect(JSON.stringify(set.mock.calls)).not.toContain(binding);
    const status = await service.status();
    expect(status).toMatchObject({ clientConfigured: true, authorized: true, expiresAt: '2026-12-06T03:00:00.000Z', reauthorizationRequired: false });
    expect(JSON.stringify(status)).not.toMatch(/client-secret|access-token|refresh-token/);
    expect(await service.accessToken()).toBe('access-token-first');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('rejects another session, expired state, denial and callback replay before sending a code', async () => {
    const { service, fetcher, advance } = setup();
    await service.saveClient(client);
    const first = await pending(service);
    await expect(service.complete({ state: first.state, code: 'private-code', binding: 'another-session' })).rejects.toMatchObject({ code: 'OAUTH2_STATE_INVALID' });
    expect(fetcher).not.toHaveBeenCalled();
    await service.complete({ state: first.state, code: 'private-code', binding });
    await expect(service.complete({ state: first.state, code: 'private-code', binding })).rejects.toMatchObject({ code: 'OAUTH2_STATE_INVALID' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const denied = await pending(service);
    await expect(service.complete({ state: denied.state, error: 'access_denied_with_raw_secret', binding })).rejects.toMatchObject({ code: 'OAUTH2_DENIED' });
    await expect(service.complete({ state: denied.state, code: 'private-code', binding })).rejects.toMatchObject({ code: 'OAUTH2_STATE_INVALID' });
    const expired = await pending(service);
    advance(601);
    await expect(service.complete({ state: expired.state, code: 'private-code', binding })).rejects.toMatchObject({ code: 'OAUTH2_STATE_INVALID' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('invalidates pending flows and existing tokens when client credentials change', async () => {
    const { service, fetcher } = setup();
    await authorize(service);
    const flow = await pending(service);
    await service.saveClient({ ...client, clientSecret: 'replacement-secret-12345' });
    await expect(service.complete({ state: flow.state, code: 'private-code', binding })).rejects.toMatchObject({ code: 'OAUTH2_STATE_INVALID' });
    expect(await service.status()).toMatchObject({ clientConfigured: true, authorized: false });
    await expect(service.accessToken()).rejects.toMatchObject({ code: 'OAUTH2_REAUTHORIZE_REQUIRED' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('serializes an in-flight exchange and a client replacement without restoring obsolete tokens', async () => {
    const { service, fetcher } = setup();
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const proceed = new Promise<void>(resolve => { release = resolve; });
    fetcher.mockImplementationOnce(async () => { entered(); await proceed; return Response.json(token()); });
    await service.saveClient(client);
    const { state } = await pending(service);
    const completing = service.complete({ state, code: 'private-code', binding });
    await started;
    const replacing = service.saveClient({ ...client, clientId: 'replacement-client-12345' });
    release();
    await Promise.all([completing, replacing]);
    expect(await service.status()).toMatchObject({ clientConfigured: true, authorized: false });
    await expect(service.accessToken()).rejects.toMatchObject({ code: 'OAUTH2_REAUTHORIZE_REQUIRED' });
  });

  it('does not accept missing scopes or retain upstream secrets in errors', async () => {
    const { service, fetcher } = setup();
    await service.saveClient(client);
    fetcher.mockResolvedValueOnce(Response.json(token({ scope: 'tweet.read users.read' })));
    const first = await pending(service);
    await expect(service.complete({ state: first.state, code: 'private-code', binding })).rejects.toMatchObject({ code: 'OAUTH2_SCOPE_MISSING' });
    expect((await service.status()).authorized).toBe(false);
    fetcher.mockRejectedValueOnce(new Error('PRIVATE client-secret access-token'));
    const second = await pending(service);
    await expect(service.complete({ state: second.state, code: 'private-code', binding })).rejects.toMatchObject({ code: 'OAUTH2_TOKEN_FAILED', message: 'X 授权服务暂时不可用，请重新发起授权或稍后重试。' });
    await expect(service.complete({ state: second.state, code: 'private-code', binding })).rejects.toMatchObject({ code: 'OAUTH2_STATE_INVALID' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('consumes concurrent callbacks once and preserves authorization when the same client is saved', async () => {
    const { service, fetcher } = setup();
    await service.saveClient(client);
    const flow = await pending(service);
    const results = await Promise.allSettled([
      service.complete({ state: flow.state, code: 'private-code', binding }),
      service.complete({ state: flow.state, code: 'private-code', binding }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'OAUTH2_STATE_INVALID' } });
    expect(fetcher).toHaveBeenCalledTimes(1);
    await service.saveClient(client);
    expect((await service.status()).authorized).toBe(true);
  });

  it('rejects missing initial scopes, app-only tokens and incomplete/masked client inputs', async () => {
    const { service, fetcher } = setup();
    await expect(service.saveClient({ ...client, clientSecret: '********' })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS_INPUT' });
    await expect(service.saveClient({ ...client, clientId: '••••1234' })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS_INPUT' });
    await service.saveClient(client);
    for (const response of [{ token_type: 'bearer', access_token: 'app-only-token', expires_in: 7200 }, { ...token(), refresh_token: undefined }]) {
      fetcher.mockResolvedValueOnce(Response.json(response));
      const flow = await pending(service);
      await expect(service.complete({ state: flow.state, code: 'private-code', binding })).rejects.toMatchObject({ code: response.scope ? 'OAUTH2_TOKEN_FAILED' : 'OAUTH2_SCOPE_MISSING' });
      expect((await service.status()).authorized).toBe(false);
    }
  });

  it('fails closed for unavailable configuration, unreadable secrets and an explicit clear', async () => {
    const { service, options, store } = setup();
    expect((await new XOAuth2Service({ ...options, masterKey: undefined }).status()).available).toBe(false);
    expect((await new XOAuth2Service({ ...options, redirectUri: 'http://evil.example/callback' }).status()).available).toBe(false);
    await expect(new XOAuth2Service({ ...options, redirectUri: undefined }).saveClient(client)).rejects.toMatchObject({ code: 'OAUTH2_REDIRECT_REQUIRED' });
    await authorize(service);
    await service.clear();
    expect(await service.hasClient()).toBe(true);
    expect(await service.status()).toMatchObject({ clientConfigured: false, authorized: false });
    await expect(service.accessToken()).rejects.toMatchObject({ code: 'OAUTH2_NOT_CONFIGURED' });
    await store.set('x_oauth2', 'broken-record');
    expect(await service.hasClient()).toBe(true);
    expect(await service.status()).toMatchObject({ authorized: false, errorCode: 'CREDENTIAL_DECRYPT_FAILED' });
    await service.saveClient(client);
    expect(await service.status()).toMatchObject({ clientConfigured: true, authorized: false });
  });
});

describe('rotating X OAuth 2.0 refresh tokens', () => {
  it('refreshes a token with ninety seconds remaining before taking a long publication snapshot', async () => {
    const { service, fetcher, advance } = setup();
    await authorize(service);
    advance(7110);
    fetcher.mockResolvedValueOnce(Response.json(token({ access_token: 'fresh-publication-token', refresh_token: 'fresh-publication-refresh' })));
    expect(await service.accessToken()).toBe('fresh-publication-token');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('refreshes once across service instances, persists rotation, and retains omitted scope or refresh_token', async () => {
    const { service, options, fetcher, advance } = setup();
    await authorize(service);
    advance(7140);
    fetcher.mockResolvedValueOnce(Response.json(token({ access_token: 'access-token-second', refresh_token: 'refresh-token-second' })));
    const worker = new XOAuth2Service(options);
    expect(await Promise.all([service.accessToken(), worker.accessToken(), worker.accessToken()])).toEqual(['access-token-second', 'access-token-second', 'access-token-second']);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const firstRefresh = new URLSearchParams(String(fetcher.mock.calls[1]?.[1]?.body));
    expect(firstRefresh.get('refresh_token')).toBe('refresh-token-first');
    advance(7140);
    fetcher.mockResolvedValueOnce(Response.json({ token_type: 'bearer', access_token: 'access-token-third', expires_in: 7200 }));
    expect(await worker.accessToken()).toBe('access-token-third');
    const secondRefresh = new URLSearchParams(String(fetcher.mock.calls[2]?.[1]?.body));
    expect(secondRefresh.get('refresh_token')).toBe('refresh-token-second');
    advance(7140);
    fetcher.mockResolvedValueOnce(Response.json(token({ access_token: 'access-token-fourth', refresh_token: 'refresh-token-fourth' })));
    await worker.accessToken();
    expect(new URLSearchParams(String(fetcher.mock.calls[3]?.[1]?.body)).get('refresh_token')).toBe('refresh-token-second');
  });

  it('requires reauthorization on invalid_grant without retrying or reviving old tokens', async () => {
    const { service, fetcher, advance } = setup();
    await authorize(service);
    advance(7140);
    fetcher.mockResolvedValueOnce(Response.json({ error: 'invalid_grant', error_description: 'raw refresh-token secret' }, { status: 400 }));
    await expect(service.accessToken()).rejects.toMatchObject({ code: 'OAUTH2_REAUTHORIZE_REQUIRED' });
    expect(await service.status()).toMatchObject({ authorized: false, reauthorizationRequired: true });
    await expect(service.accessToken()).rejects.toMatchObject({ code: 'OAUTH2_REAUTHORIZE_REQUIRED' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('keeps stored authorization after network failure and invalidates a reduced refresh scope', async () => {
    const { service, fetcher, advance } = setup();
    await authorize(service);
    advance(7140);
    fetcher.mockRejectedValueOnce(new Error('private token response'));
    await expect(service.accessToken()).rejects.toMatchObject({ code: 'OAUTH2_TOKEN_FAILED' });
    expect((await service.status()).authorized).toBe(true);
    fetcher.mockResolvedValueOnce(Response.json(token({ scope: 'tweet.read users.read' })));
    await expect(service.accessToken()).rejects.toMatchObject({ code: 'OAUTH2_SCOPE_MISSING' });
    expect(await service.status()).toMatchObject({ authorized: false, reauthorizationRequired: true });
  });
});

describe('OAuth 2.0 write and identity adapters', () => {
  it('reports the real bearer HTTP 402 response as depleted credits without retrying', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ title: 'Payment Required', type: 'https://api.x.com/2/problems/credits-depleted', token: 'private-upstream-token' }, { status: 402 }));
    const writer = new XOfficialWriter({ ...pricing, bearerToken: 'private-user-access-token', fetcher });
    await expect(writer.publish('hello')).rejects.toMatchObject({ code: 'X_CREDITS_DEPLETED', statusCode: 402 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('sends bearer-authenticated v2 media, ALT and post calls without redirects or retries', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async url => Response.json({ data: { id: String(url).endsWith('/tweets') ? 'post-id' : 'media-id' } }));
    const writer = new XOfficialWriter({ ...pricing, bearerToken: 'private-user-access-token', fetcher });
    expect(await writer.uploadMedia(new Uint8Array([1, 2]), 'image/png')).toEqual({ id: 'media-id' });
    await writer.setMediaMetadata('media-id', 'ALT description');
    expect(await writer.publish('hello', undefined, ['media-id'])).toEqual({ id: 'post-id' });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['https://api.x.com/2/media/upload', 'https://api.x.com/2/media/metadata', 'https://api.x.com/2/tweets']);
    for (const [, init] of fetcher.mock.calls) {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer private-user-access-token');
      expect(init?.redirect).toBe('error');
    }
    fetcher.mockResolvedValueOnce(Response.json({ error: 'private-token' }, { status: 500 }));
    await expect(writer.publish('uncertain')).rejects.toMatchObject({ code: 'PUBLISH_OUTCOME_UNKNOWN' });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('prefers OAuth 2.0, pins a publication token, verifies identity and never falls back after disconnect', async () => {
    const { service, fetcher } = setup();
    await authorize(service);
    const old = { appKey: 'legacy-app-key', appSecret: 'legacy-app-secret', accessToken: 'legacy-access-token', accessSecret: 'legacy-access-secret' };
    const vault = new CredentialVault({ store: new MemorySecrets(), fallback: { x_official: old } });
    const legacy = vi.fn();
    const seen: string[] = [];
    const writer = new ManagedWriteAdapter({ vault, oauth2: service, pricing, writerFactory: legacy, oauth2WriterFactory: (accessToken, fees) => {
      seen.push(accessToken);
      return { mode: 'live', ...fees, publish: async () => ({ id: 'snapshot-post' }) };
    } });
    const pinned = await writer.snapshot();
    await pinned.publish('main');
    await pinned.publish('reply', 'snapshot-post');
    expect(seen).toEqual(['access-token-first']);
    const tester = new ManagedConnectionTester({ vault, oauth2: service, xCostMicros: 100, oauth2IdentityClientFactory: accessToken => {
      expect(accessToken).toBe('access-token-first');
      return { getMe: async () => ({ data: { username: 'the_owner' } }) };
    } });
    expect(await tester.test('x_official')).toEqual({ handle: 'the_owner' });
    await service.clear();
    await expect(writer.ensureReady()).rejects.toMatchObject({ code: 'OAUTH2_NOT_CONFIGURED' });
    await expect(tester.ensureReady('x_official')).rejects.toMatchObject({ code: 'OAUTH2_NOT_CONFIGURED' });
    expect(legacy).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
