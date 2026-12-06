import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDatabaseClient, createPersistence } from '@x-pulse/database';
import { XOAuth2Service } from '@x-pulse/gateway';

const databaseUrl = process.env.DATABASE_URL ?? 'postgresql://xpulse:xpulse_dev@127.0.0.1:15432/xpulse?schema=public';
const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:16379';
const namespace = `oauth-integration:${randomUUID()}:`;
const first = createPersistence({ databaseUrl, redisUrl, cachePrefix: namespace });
const second = createPersistence({ databaseUrl, redisUrl, cachePrefix: namespace });
const db = createDatabaseClient(databaseUrl);
const secretStore = (persistence: typeof first) => ({
  get: (key: string) => persistence.secrets.get(namespace + key),
  set: (key: string, value: string) => persistence.secrets.set(namespace + key, value),
});

beforeAll(async () => { await db.$connect(); });
afterAll(async () => {
  try { await db.systemSetting.deleteMany({ where: { key: { startsWith: `credential:${namespace}` } } }); }
  finally { await Promise.all([first.close(), second.close(), db.$disconnect()]); }
});

it('persists encrypted OAuth state and serializes rotated token refresh across API/worker clients', async () => {
  let now = Date.now();
  let refreshes = 0;
  let rejectRefresh = false;
  const clientSecret = 'integration-client-secret-hidden';
  const scope = 'tweet.read tweet.write users.read offline.access media.write';
  const fetcher: typeof fetch = async (_url, init) => {
    const body = new URLSearchParams(String(init?.body));
    expect(init?.redirect).toBe('error');
    if (body.get('grant_type') === 'refresh_token') {
      refreshes++;
      expect(body.get('refresh_token')).toBe(refreshes === 1 ? 'integration-refresh-token-one' : 'integration-refresh-token-two');
      if (rejectRefresh) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      await new Promise(resolve => setTimeout(resolve, 100));
      return Response.json({ token_type: 'bearer', access_token: 'integration-access-token-two', refresh_token: 'integration-refresh-token-two', expires_in: 3600, scope });
    }
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code_verifier')).toBeTruthy();
    return Response.json({ token_type: 'bearer', access_token: 'integration-access-token-one', refresh_token: 'integration-refresh-token-one', expires_in: 3600, scope });
  };
  const options = { masterKey: '2'.repeat(64), redirectUri: 'https://example.com/x-pulse/oauth/x/callback', fetcher, now: () => new Date(now) };
  const api = new XOAuth2Service({ ...options, store: secretStore(first), cache: first.cache });
  await api.saveClient({ clientId: 'integration-client-id', clientSecret });
  const authorization = new URL((await api.start('integration-browser-binding')).authorizationUrl);
  const worker = new XOAuth2Service({ ...options, store: secretStore(second), cache: second.cache });
  await worker.complete({ state: authorization.searchParams.get('state')!, code: 'integration-code', binding: 'integration-browser-binding' });
  expect(await api.accessToken()).toBe('integration-access-token-one');
  const rows = await db.systemSetting.findMany({ where: { key: { startsWith: `credential:${namespace}` } } });
  expect(rows).toHaveLength(1);
  for (const secret of [clientSecret, 'integration-access-token-one', 'integration-refresh-token-one']) expect(rows[0]!.valueEncrypted).not.toContain(secret);
  const publicStatus = JSON.stringify(await worker.status());
  expect(publicStatus).not.toContain(clientSecret);
  expect(publicStatus).not.toContain('integration-access-token-one');
  await expect(api.complete({ state: authorization.searchParams.get('state')!, code: 'replayed-code', binding: 'integration-browser-binding' })).rejects.toThrow();

  now += 3_601_000;
  const tokens = await Promise.all([api.accessToken(), worker.accessToken(), api.accessToken(), worker.accessToken()]);
  expect(tokens).toEqual(Array(4).fill('integration-access-token-two'));
  expect(refreshes).toBe(1);
  now += 3_601_000;
  rejectRefresh = true;
  await expect(worker.accessToken()).rejects.toThrow();
  expect(await api.status()).toMatchObject({ authorized: false, reauthorizationRequired: true, clientConfigured: true });
  expect(await api.hasClient()).toBe(true);
  await api.clear();
  expect(await worker.status()).toMatchObject({ clientConfigured: false, authorized: false });
  expect(await worker.hasClient()).toBe(true);
});
