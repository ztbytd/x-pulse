import { DomainError, type CacheStore, type Mode } from '@x-pulse/core';

function pause(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const aborted = () => { clearTimeout(timer); reject(signal?.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', aborted); resolve(); }, ms);
    signal?.addEventListener('abort', aborted, { once: true });
  });
}

/** A shared reservation spaces reads across API and worker processes. It never retries a request. */
export function createPacedXReadFetch(options: { cache: CacheStore; mode: Mode; fetcher?: typeof fetch; spacingMs?: number }): typeof fetch {
  const fetcher = options.fetcher ?? fetch;
  const spacing = options.spacingMs ?? 5100;
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== 'https://api.twitterapi.io') throw new DomainError('UNSAFE_READ_ENDPOINT', 422, '读取地址不受支持。');
    if (init?.signal?.aborted) throw init.signal.reason;
    const slot = await options.cache.withLock(`read-slot:${options.mode}:twitterapi_io`, async () => {
      const now = Date.now();
      const next = await options.cache.get<number>(`read-next:${options.mode}:twitterapi_io`);
      const at = Math.max(now, next ?? now);
      if (at - now > 30_000) throw new DomainError('UPSTREAM_RATE_LIMITED', 429, '读取请求较多，请稍后再试。');
      await options.cache.set(`read-next:${options.mode}:twitterapi_io`, at + spacing, 120);
      return at;
    });
    const wait = slot - Date.now();
    if (wait > 0) await pause(wait, init?.signal);
    if (init?.signal?.aborted) throw init.signal.reason;
    return fetcher(input, init);
  };
}
