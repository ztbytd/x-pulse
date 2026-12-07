import { describe, expect, it, vi } from 'vitest';
import { proxyRequest } from './proxy';

const origin = 'http://localhost:3000';
function request(method = 'GET', path = '/api/backend/v1/auth/session', body?: string, headers: Record<string, string> = {}) {
  return new Request(`${origin}${path}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json', Origin: origin } : {}), ...headers }, ...(body ? { body } : {}) });
}

describe('same-origin API proxy', () => {
  it('forwards only registered automation operations and preserves their application scope', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true }));
    for (const [method, path] of [
      ['GET', 'v1/automation/plans'], ['POST', 'v1/automation/plans'], ['PUT', 'v1/automation/plans/plan-id'],
      ['POST', 'v1/automation/plans/plan-id/trial'], ['POST', 'v1/automation/plans/plan-id/preview-day'],
      ['POST', 'v1/automation/plans/plan-id/generate-day'], ['POST', 'v1/automation/runs/run-id/approve'],
      ['GET', 'v1/automation/runs'], ['PATCH', 'v1/automation/runs/run-id'], ['POST', 'v1/automation/runs/run-id/skip'],
      ['GET', 'v1/settings/ai'], ['PUT', 'v1/settings/ai'], ['GET', 'v1/settings/ai/models'], ['POST', 'v1/settings/ai/test'],
      ['GET', 'v1/settings/search'], ['PUT', 'v1/settings/search'], ['DELETE', 'v1/settings/search/deepseek'], ['POST', 'v1/settings/search/test'],
    ]) {
      const response = await proxyRequest(request(method, `/x-pulse/api/backend/${path}`, ['GET', 'DELETE'].includes(method) ? undefined : '{}', { Origin: origin }), path.split('/'), { fetcher });
      expect(response.status).toBe(200);
      expect(String(fetcher.mock.calls.at(-1)![0])).toBe(`http://127.0.0.1:4000/api/${path}`);
    }
    const before = fetcher.mock.calls.length;
    expect((await proxyRequest(request('POST', '/api/backend/v1/automation/runs/run-id/execute', '{}'), ['v1', 'automation', 'runs', 'run-id', 'execute'], { fetcher })).status).toBe(404);
    expect((await proxyRequest(request('GET'), ['v1', 'settings', 'search', 'unregistered'], { fetcher })).status).toBe(404);
    expect(fetcher.mock.calls.length).toBe(before);
  });
  it('forwards only approved headers and preserves signed cookie responses', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ authenticated: true }, { headers: { 'Set-Cookie': 'xpulse_session=signed; HttpOnly; SameSite=Lax; Path=/' } }));
    const response = await proxyRequest(request('POST', '/api/backend/v1/auth/login', '{"username":"admin","password":"sample"}', {
      Authorization: 'Bearer never-forward-this', Cookie: 'xpulse_session=prior', 'X-Forwarded-Host': 'attacker.example',
    }), ['v1', 'auth', 'login'], { fetcher });
    expect(response.status).toBe(200);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe('http://127.0.0.1:4000/api/v1/auth/login');
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBeNull();
    expect(headers.get('x-forwarded-host')).toBeNull();
    expect(headers.get('cookie')).toBe('xpulse_session=prior');
    expect(headers.get('origin')).toBe(origin);
    expect(response.headers.get('set-cookie')).toContain('HttpOnly');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
  it('blocks cross-site, missing origin and non-JSON mutations before fetch', async () => {
    const fetcher = vi.fn<typeof fetch>();
    for (const headers of [{ Origin: 'https://attacker.example' }, { Origin: '' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
      const response = await proxyRequest(request('POST', '/api/backend/v1/auth/login', '{}', headers), ['v1', 'auth', 'login'], { fetcher });
      expect(response.status).toBe(403);
    }
    const response = await proxyRequest(request('POST', '/api/backend/v1/auth/login', '{}', { 'Content-Type': 'text/plain' }), ['v1', 'auth', 'login'], { fetcher });
    expect(response.status).toBe(415);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('uses the original Host when Next canonicalizes the internal request URL', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ authenticated: true }));
    const incoming = new Request('http://localhost:3100/api/backend/v1/auth/login', {
      method: 'POST', headers: { Host: '127.0.0.1:3100', Origin: 'http://127.0.0.1:3100', 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }, body: '{}',
    });
    expect((await proxyRequest(incoming, ['v1', 'auth', 'login'], { fetcher })).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('limits routes and methods and disallows path traversal', async () => {
    const fetcher = vi.fn<typeof fetch>();
    for (const segments of [['..', 'health'], ['v1', 'settings', '..%2fsecret'], ['v1', 'http:', 'attacker'], ['v1', 'unknown', 'action']]) {
      expect((await proxyRequest(request(), segments, { fetcher })).status).toBe(404);
    }
    expect((await proxyRequest(request('DELETE'), ['v1', 'auth', 'session'], { fetcher })).status).toBe(405);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('blocks navigations that could spend credits through a GET request', async () => {
    const fetcher = vi.fn<typeof fetch>();
    for (const site of ['cross-site', 'same-site']) {
      const response = await proxyRequest(request('GET', '/api/backend/v1/hot/posts?forceRefresh=true', undefined, { Cookie: 'xpulse_session=valid', 'Sec-Fetch-Site': site }), ['v1', 'hot', 'posts'], { fetcher });
      expect(response.status).toBe(403);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('preserves query parameters without changing the upstream origin', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ posts: [] }));
    await proxyRequest(request('GET', '/api/backend/v1/search/posts?q=AI%20OR%20robots&forceRefresh=false'), ['v1', 'search', 'posts'], { fetcher });
    const url = new URL(String(fetcher.mock.calls[0]![0]));
    expect(url.searchParams.get('q')).toBe('AI OR robots');
    expect(url.searchParams.get('forceRefresh')).toBe('false');
    expect(url.origin).toBe('http://127.0.0.1:4000');
  });
  it('accepts a same-origin bodyless DELETE without inventing a JSON payload', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    const incoming = request('DELETE', '/api/backend/v1/keywords/example-id', undefined, { Origin: origin });
    expect((await proxyRequest(incoming, ['v1', 'keywords', 'example-id'], { fetcher })).status).toBe(204);
    expect(fetcher.mock.calls[0]?.[1]?.body).toBeUndefined();
    const streamedEmpty = new Request(`${origin}/api/backend/v1/keywords/example-id`, {
      method: 'DELETE', headers: { Origin: origin },
      body: new ReadableStream({ start(controller) { controller.close(); } }), duplex: 'half',
    } as RequestInit);
    expect((await proxyRequest(streamedEmpty, ['v1', 'keywords', 'example-id'], { fetcher })).status).toBe(204);
  });
  it('bounds incoming bodies and redacts upstream connection errors', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('secret upstream response'));
    const oversized = await proxyRequest(request('POST', '/api/backend/v1/auth/login', 'x'.repeat(1_048_577)), ['v1', 'auth', 'login'], { fetcher });
    expect(oversized.status).toBe(413);
    expect(fetcher).not.toHaveBeenCalled();
    const failed = await proxyRequest(request(), ['v1', 'auth', 'session'], { fetcher });
    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain('secret');
  });
  it('preserves multipart boundaries and binary image content for uploads', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ mediaId: 'id' }));
    const body = new FormData();
    body.set('file', new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }), 'fixture.png');
    const incoming = new Request(`${origin}/api/backend/v1/media/upload`, { method: 'POST', headers: { Origin: origin }, body });
    expect((await proxyRequest(incoming, ['v1', 'media', 'upload'], { fetcher })).status).toBe(200);
    const headers = new Headers(fetcher.mock.calls[0]?.[1]?.headers);
    expect(headers.get('content-type')).toContain('multipart/form-data; boundary=');
    expect(fetcher.mock.calls[0]?.[1]?.body).toBeInstanceOf(Uint8Array);
  });
  it('preserves media response protections and binary bytes', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71]);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(bytes, { headers: {
      'Content-Type': 'image/png', 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff',
      'X-Internal-Debug': 'never-forward',
    } }));
    const response = await proxyRequest(request('GET'), ['v1', 'media', 'example-id', 'content'], { fetcher });
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('content-disposition')).toBe('inline');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('x-internal-debug')).toBeNull();
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  });
  it('allows same-origin OAuth configuration and start while reserving callback for its dedicated route', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ available: true }));
    for (const [method, segments, body] of [
      ['GET', ['v1', 'settings', 'oauth', 'x'], undefined],
      ['PUT', ['v1', 'settings', 'oauth', 'x'], '{}'],
      ['DELETE', ['v1', 'settings', 'oauth', 'x'], '{"confirm":true}'],
      ['POST', ['v1', 'settings', 'oauth', 'x', 'start'], '{}'],
    ] as const) {
      expect((await proxyRequest(request(method, `/api/backend/${segments.join('/')}`, body), [...segments], { fetcher })).status).toBe(200);
    }
    expect((await proxyRequest(request(), ['v1', 'oauth', 'x', 'callback'], { fetcher })).status).toBe(404);
    const before = fetcher.mock.calls.length;
    expect((await proxyRequest(request('POST', '/api/backend/v1/settings/oauth/x/start', '{}', { 'Sec-Fetch-Site': 'cross-site' }), ['v1', 'settings', 'oauth', 'x', 'start'], { fetcher })).status).toBe(403);
    expect(fetcher.mock.calls.length).toBe(before);
  });
});
