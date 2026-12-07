import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryCache } from '@x-pulse/core';
import { createPacedXReadFetch } from './x-read-fetch.js';

afterEach(() => vi.useRealTimers());
describe('shared X read pacing', () => {
  it('spaces simultaneous reads across separate API and worker wrappers sharing storage', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-07T00:00:00Z'));
    const cache = new MemoryCache(), upstream = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({}));
    const api = createPacedXReadFetch({ cache, mode: 'live', fetcher: upstream });
    const worker = createPacedXReadFetch({ cache, mode: 'live', fetcher: upstream });
    const first = api('https://api.twitterapi.io/twitter/tweet/advanced_search');
    const second = worker('https://api.twitterapi.io/twitter/tweet/advanced_search');
    await vi.advanceTimersByTimeAsync(0); expect(upstream).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5099); expect(upstream).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); await Promise.all([first, second]); expect(upstream).toHaveBeenCalledTimes(2);
  });
  it('does not dispatch an aborted queued request or forward credentials to another origin', async () => {
    vi.useFakeTimers();
    const upstream = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({}));
    const fetcher = createPacedXReadFetch({ cache: new MemoryCache(), mode: 'live', fetcher: upstream });
    await fetcher('https://api.twitterapi.io/twitter/tweet/advanced_search');
    const controller = new AbortController();
    const queued = fetcher('https://api.twitterapi.io/twitter/tweet/advanced_search', { signal: controller.signal });
    const rejected = expect(queued).rejects.toBeDefined();
    await vi.advanceTimersByTimeAsync(0); controller.abort(); await rejected;
    await expect(fetcher('https://example.org/', { headers: { 'X-API-Key': 'fake-test-key' } })).rejects.toMatchObject({ code: 'UNSAFE_READ_ENDPOINT' });
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});
