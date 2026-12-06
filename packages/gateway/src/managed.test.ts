import { describe, expect, it, vi } from 'vitest';
import {
  BudgetGuard, CredentialVault, MemoryCache, MemoryLedger, MemoryMediaStore,
  MemorySecrets, MemoryTasks, PublishService, type FeedQuery, type WriteAdapter,
} from '@x-pulse/core';
import { ManagedConnectionTester, ManagedReadAdapter, ManagedWriteAdapter } from './managed.js';

const pricing = { textCostMicros: 15000, urlCostMicros: 200000, mediaUploadCostMicros: 0, mediaMetadataCostMicros: 5000 };
const xCredentials = { appKey: 'app-key-current-1234', appSecret: 'app-secret-current-5678', accessToken: 'access-token-current-9012', accessSecret: 'access-secret-current-3456' };
const query: FeedQuery = { source: 'keyword', q: 'AI', limit: 20, minLikes: 0, sortBy: 'score', excludeReplies: true, excludeRetweets: true, windowHours: 24, woeid: 1, forceRefresh: false };
function vault() { return new CredentialVault({ store: new MemorySecrets(), masterKey: 'ab'.repeat(32), fallback: { twitterapi_io: { apiKey: 'environment-key-1234' }, x_official: xCredentials } }); }

describe('managed live adapters', () => {
  it('uses updated encrypted read keys immediately without a restart', async () => {
    const secrets = vault();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ tweets: [] }));
    const reader = new ManagedReadAdapter({ vault: secrets, readPageCostMicros: 3000, trendsRequestCostMicros: 1500, fetcher });
    await reader.ensureReady();
    expect(fetcher).not.toHaveBeenCalled();
    await reader.search(query);
    await secrets.save('twitterapi_io', { apiKey: 'newly-saved-key-5678' });
    await reader.search(query);
    expect(fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get('X-API-Key'))).toEqual(['environment-key-1234', 'newly-saved-key-5678']);
    await secrets.clear('twitterapi_io');
    await expect(reader.ensureReady()).rejects.toMatchObject({ code: 'CREDENTIALS_UNAVAILABLE' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('refreshes writer credentials for publishing and media operations', async () => {
    const secrets = vault();
    const usedKeys: string[] = [];
    const sent = vi.fn(async () => ({ id: 'published-id' }));
    const uploaded = vi.fn(async () => ({ id: 'media-id' }));
    const metadata = vi.fn(async () => {});
    const writer = new ManagedWriteAdapter({ vault: secrets, pricing, writerFactory: credentials => {
      usedKeys.push(credentials.appKey);
      return { mode: 'live', ...pricing, publish: sent, uploadMedia: uploaded, setMediaMetadata: metadata } satisfies WriteAdapter;
    } });
    await writer.ensureReady();
    expect(usedKeys).toHaveLength(0);
    await writer.publish('hello', undefined, ['media-id']);
    await secrets.save('x_official', { ...xCredentials, appKey: 'newly-saved-app-key-5678' });
    await writer.uploadMedia(new Uint8Array([1, 2]), 'image/png');
    await writer.setMediaMetadata('media-id', 'alt text');
    expect(usedKeys).toEqual([xCredentials.appKey, 'newly-saved-app-key-5678', 'newly-saved-app-key-5678']);
    expect(sent).toHaveBeenCalledWith('hello', undefined, ['media-id']);
    expect(metadata).toHaveBeenCalledWith('media-id', 'alt text');
  });
});

describe('lightweight connection protocol', () => {
  it('uses the documented read account endpoint without returning balances or credentials', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ recharge_credits: 123456 }));
    const tester = new ManagedConnectionTester({ vault: vault(), readCostMicros: 100, fetcher });
    await tester.ensureReady('twitterapi_io');
    expect(await tester.test('twitterapi_io')).toEqual({});
    expect(fetcher).toHaveBeenCalledWith('https://api.twitterapi.io/oapi/my/info', expect.objectContaining({ redirect: 'error', headers: { 'X-API-Key': 'environment-key-1234' } }));
  });
  it('verifies X identity with injected clients and sanitizes failures', async () => {
    const getMe = vi.fn(async () => ({ data: { username: 'verified_user' } }));
    const tester = new ManagedConnectionTester({ vault: vault(), xCostMicros: 10000, identityClientFactory: () => ({ getMe }) });
    expect(await tester.test('x_official')).toEqual({ handle: 'verified_user' });
    const failure = new ManagedConnectionTester({ vault: vault(), xCostMicros: 10000, identityClientFactory: () => ({ getMe: async () => { throw new Error('raw secret OAuth token'); } }) });
    await expect(failure.test('x_official')).rejects.toMatchObject({ code: 'CONNECTION_FAILED', message: 'X 官方服务连接未验证成功。' });
    expect(getMe).toHaveBeenCalledTimes(1);
  });
  it('requires an explicit positive fee before making a connection request', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const tester = new ManagedConnectionTester({ vault: vault(), fetcher });
    await expect(tester.ensureReady('twitterapi_io')).rejects.toMatchObject({ code: 'CONNECTION_PRICE_REQUIRED' });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('logical publication credential snapshots', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWOITnjwH4QZYAwAWOIKaedAoIcAAAAASUVORK5CYII=', 'base64');
  function publication(writer: WriteAdapter) {
    const cache = new MemoryCache();
    const media = new MemoryMediaStore({ cache });
    const budget = new BudgetGuard(new MemoryLedger(), { monthlyLimitMicros: 1_000_000 });
    return { media, budget, service: new PublishService({ writer, media, budget, tasks: new MemoryTasks(), cache }) };
  }
  it('keeps a split main and reply on one account while the next publication uses a newly saved account', async () => {
    const secrets = vault();
    const replacement = { ...xCredentials, appKey: 'account-B-app-key-5678' };
    const calls: { key: string; replyTo: string | null }[] = [];
    const factory = vi.fn((credentials: typeof xCredentials): WriteAdapter => ({
      mode: 'live', ...pricing,
      publish: async (_content, replyTo) => {
        calls.push({ key: credentials.appKey, replyTo: replyTo ?? null });
        if (!replyTo) await secrets.save('x_official', replacement);
        return { id: replyTo ? `reply-${credentials.appKey}` : `main-${credentials.appKey}` };
      },
    }));
    const writer = new ManagedWriteAdapter({ vault: secrets, pricing, writerFactory: factory });
    const { service } = publication(writer);
    const input = { content: 'An update https://example.com', allowUrl: false, splitUrlToReply: true, idempotencyKey: 'snapshot-split-0001' };
    expect((await service.publish(input)).status).toBe('published');
    expect(calls.map(call => call.key)).toEqual([xCredentials.appKey, xCredentials.appKey]);
    expect((await service.publish({ ...input, idempotencyKey: 'snapshot-split-0002' })).status).toBe('published');
    expect(calls.map(call => call.key)).toEqual([xCredentials.appKey, xCredentials.appKey, replacement.appKey, replacement.appKey]);
    expect(factory).toHaveBeenCalledTimes(2);
    // Idempotent replay neither refreshes the adapter nor sends another post.
    await service.publish(input);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(4);
  });
  it('uses the same account for media, ALT and publication even if settings are cleared during the upload', async () => {
    const secrets = vault();
    const calls: { step: string; key: string }[] = [];
    const writer = new ManagedWriteAdapter({ vault: secrets, pricing, writerFactory: credentials => ({
      mode: 'live', ...pricing,
      uploadMedia: async () => { calls.push({ step: 'upload', key: credentials.appKey }); await secrets.clear('x_official'); return { id: 'pinned-media' }; },
      setMediaMetadata: async () => { calls.push({ step: 'alt', key: credentials.appKey }); },
      publish: async () => { calls.push({ step: 'main', key: credentials.appKey }); return { id: 'pinned-main' }; },
    }) });
    const { service, media, budget } = publication(writer);
    const asset = await media.create('live', png, 'image/png', 'an image');
    const input = { content: 'Image update', allowUrl: false, splitUrlToReply: false, idempotencyKey: 'snapshot-media-0001', mediaIds: [asset.id], mediaVersions: [1] };
    expect((await service.publish(input)).status).toBe('published');
    expect(calls).toEqual([{ step: 'upload', key: xCredentials.appKey }, { step: 'alt', key: xCredentials.appKey }, { step: 'main', key: xCredentials.appKey }]);
    await expect(service.publish({ ...input, idempotencyKey: 'snapshot-media-0002' })).rejects.toMatchObject({ code: 'CREDENTIALS_UNAVAILABLE' });
    expect(calls).toHaveLength(3);
    expect((await budget.summary()).requests).toBe(1);
  });
  it('does not share a mutable credential snapshot between concurrent publications', async () => {
    const secrets = vault();
    const replacement = { ...xCredentials, appKey: 'concurrent-account-B-5678' };
    let entered!: () => void;
    let release!: () => void;
    const firstEntered = new Promise<void>(resolve => { entered = resolve; });
    const firstCanFinish = new Promise<void>(resolve => { release = resolve; });
    const calls: { key: string; reply: boolean }[] = [];
    const writer = new ManagedWriteAdapter({ vault: secrets, pricing, writerFactory: credentials => ({
      mode: 'live', ...pricing,
      publish: async (_content, replyTo) => {
        calls.push({ key: credentials.appKey, reply: Boolean(replyTo) });
        if (!replyTo && credentials.appKey === xCredentials.appKey) { entered(); await firstCanFinish; }
        return { id: `${replyTo ? 'reply' : 'main'}-${credentials.appKey}` };
      },
    }) });
    const { service } = publication(writer);
    const input = { content: 'Concurrent update https://example.com', allowUrl: false, splitUrlToReply: true, idempotencyKey: 'snapshot-concurrent-0001' };
    const first = service.publish(input);
    await firstEntered;
    try {
      await secrets.save('x_official', replacement);
      expect((await service.publish({ ...input, idempotencyKey: 'snapshot-concurrent-0002' })).status).toBe('published');
    } finally { release(); }
    expect((await first).status).toBe('published');
    expect(calls).toEqual([
      { key: xCredentials.appKey, reply: false },
      { key: replacement.appKey, reply: false },
      { key: replacement.appKey, reply: true },
      { key: xCredentials.appKey, reply: true },
    ]);
  });
});
