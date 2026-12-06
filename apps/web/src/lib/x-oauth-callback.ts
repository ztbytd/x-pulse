import { appPath } from './paths';

type CallbackResult = 'connected' | 'denied' | 'expired' | 'session' | 'configuration' | 'failed';

function finish(result: CallbackResult): Response {
  return new Response(null, {
    status: 303,
    headers: {
      Location: `${appPath('/settings')}?x_oauth=${result}`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** The one cross-site callback exception. The API verifies the session and one-use state. */
export async function xOAuthCallback(request: Request, options: { baseUrl?: string; fetcher?: typeof fetch } = {}): Promise<Response> {
  if (request.method !== 'GET') return finish('failed');
  const input = new URL(request.url).searchParams;
  const names = ['state', 'code', 'error'] as const;
  for (const name of names) {
    if (input.getAll(name).length > 1) return finish('failed');
  }
  const state = input.get('state');
  const code = input.get('code');
  const error = input.get('error');
  if (!state || !/^[A-Za-z0-9_-]{32,256}$/.test(state)
    || Boolean(code) === Boolean(error)
    || (code !== null && (!code.length || code.length > 8192 || /[\x00-\x20\x7f]/.test(code)))
    || (error !== null && !/^[a-zA-Z0-9_-]{1,128}$/.test(error))) return finish('failed');
  const cookie = request.headers.get('cookie');
  if (!cookie) return finish('session');
  let upstream: URL;
  try {
    const base = new URL(options.baseUrl ?? process.env.API_BASE_URL ?? 'http://127.0.0.1:4000');
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw new Error('Invalid API URL');
    upstream = new URL('/api/v1/oauth/x/callback', base);
  } catch { return finish('configuration'); }
  upstream.searchParams.set('state', state);
  if (code) upstream.searchParams.set('code', code);
  if (error) upstream.searchParams.set('error', error);
  try {
    const response = await (options.fetcher ?? fetch)(upstream, {
      method: 'GET', headers: { Cookie: cookie }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(25_000),
    });
    if (response.ok) {
      const result: unknown = await response.json();
      return finish(result && typeof result === 'object' && 'success' in result && result.success === true ? 'connected' : 'failed');
    }
    if (response.status === 401) return finish('session');
    const data = await response.json().catch(() => null) as { error?: { code?: string } } | null;
    const code = data?.error?.code;
    if (code === 'OAUTH2_DENIED') return finish('denied');
    if (code === 'OAUTH2_STATE_INVALID') return finish('expired');
    if (code && ['OAUTH2_NOT_CONFIGURED', 'OAUTH2_REDIRECT_REQUIRED', 'MASTER_KEY_REQUIRED'].includes(code)) return finish('configuration');
    return finish('failed');
  } catch { return finish('failed'); }
}
