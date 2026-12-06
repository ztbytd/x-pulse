import { afterEach, describe, expect, it, vi } from 'vitest';
import { xOAuthCallback } from './x-oauth-callback';

const state = 's'.repeat(43);
const authorizationCode = 'sensitive-code-that-is-never-returned';
const callback = (query = `state=${state}&code=${authorizationCode}`, headers: Record<string, string> = {}) => new Request(`https://attacker-host.example/x-pulse/oauth/x/callback?${query}`, {
  headers: { Cookie: 'xpulse_session=signed-admin-session', 'Sec-Fetch-Site': 'cross-site', ...headers },
});
afterEach(() => vi.unstubAllEnvs());

describe('dedicated X OAuth callback', () => {
  it('forwards only allowlisted query and cookie then strips code and state from the browser URL', async () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/x-pulse');
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ success: true, token: 'never-forward-this' }));
    const response = await xOAuthCallback(callback(`state=${state}&code=${authorizationCode}&redirect_uri=https://evil.example&error_description=secret`, { Authorization: 'Bearer forbidden', Origin: 'https://x.com', 'X-Forwarded-Host': 'evil.example' }), { fetcher, baseUrl: 'http://127.0.0.1:4210' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/x-pulse/settings?x_oauth=connected');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
    const [url, init] = fetcher.mock.calls[0]!;
    const upstream = new URL(String(url));
    expect(upstream.origin + upstream.pathname).toBe('http://127.0.0.1:4210/api/v1/oauth/x/callback');
    expect([...upstream.searchParams.keys()]).toEqual(['state', 'code']);
    expect(upstream.searchParams.get('code')).toBe(authorizationCode);
    expect(new Headers(init?.headers).get('cookie')).toBe('xpulse_session=signed-admin-session');
    expect(new Headers(init?.headers).get('origin')).toBeNull();
    expect(new Headers(init?.headers).get('authorization')).toBeNull();
    expect(new Headers(init?.headers).get('sec-fetch-site')).toBeNull();
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
  it('does not contact API for malformed, ambiguous, missing or duplicate authorization parameters', async () => {
    const fetcher = vi.fn<typeof fetch>();
    for (const query of ['', `state=${state}`, `code=${authorizationCode}`, `state=short&code=${authorizationCode}`, `state=${state}&state=${state}&code=${authorizationCode}`, `state=${state}&code=one&code=two`, `state=${state}&code=one&error=access_denied`, `state=${state}&code=bad%0Acode`, `state=${state}&error=bad%0Aerror`]) {
      const result = await xOAuthCallback(callback(query), { fetcher });
      expect(result.headers.get('location')).toContain('x_oauth=failed');
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('requires a session cookie and a safe configured API base', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const noCookie = callback(); noCookie.headers.delete('cookie');
    expect((await xOAuthCallback(noCookie, { fetcher })).headers.get('location')).toContain('x_oauth=session');
    for (const baseUrl of ['file:///tmp/token', 'https://user:secret@example.com', 'https://example.com/nested', 'https://example.com?leak=secret']) {
      expect((await xOAuthCallback(callback(), { fetcher, baseUrl })).headers.get('location')).toContain('x_oauth=configuration');
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    [400, 'OAUTH2_DENIED', 'denied'],
    [400, 'OAUTH2_STATE_INVALID', 'expired'],
    [401, 'UNAUTHORIZED', 'session'],
    [503, 'OAUTH2_NOT_CONFIGURED', 'configuration'],
    [503, 'OAUTH2_REDIRECT_REQUIRED', 'configuration'],
    [502, 'OAUTH2_TOKEN_FAILED', 'failed'],
    [400, 'arbitrary-secret-error', 'failed'],
  ])('maps API status %i/%s to a fixed result without forwarding errors', async (status, code, result) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: { code, message: authorizationCode } }, { status }));
    const response = await xOAuthCallback(callback(`state=${state}&error=access_denied`), { fetcher });
    expect(response.headers.get('location')).toBe(`/settings?x_oauth=${result}`);
    expect(await response.text()).toBe('');
  });
  it('does not treat an unexpected success payload, redirect, or network error as authorization', async () => {
    for (const response of [Response.json({ access_token: 'secret' }), new Response(null, { status: 302, headers: { Location: 'https://evil.example/secret' } })]) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
      const result = await xOAuthCallback(callback(), { fetcher });
      expect(result.headers.get('location')).toBe('/settings?x_oauth=failed');
      expect(result.headers.get('set-cookie')).toBeNull();
    }
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error(`network failure ${authorizationCode}`));
    expect((await xOAuthCallback(callback(), { fetcher })).headers.get('location')).toBe('/settings?x_oauth=failed');
  });
});
