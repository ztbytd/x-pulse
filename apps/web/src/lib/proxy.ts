const MAX_BODY_BYTES = 1_048_576;
const MAX_UPLOAD_BYTES = 6 * 1_048_576;
const paths: Array<[RegExp, readonly string[]]> = [
  [/^v1\/auth\/(login|logout)$/, ['POST']],
  [/^v1\/auth\/session$/, ['GET']],
  [/^v1\/(hot\/(posts|trends)|search\/posts|billing\/(summary|usage)|posts\/tasks|settings)$/, ['GET']],
  [/^v1\/posts\/publish$/, ['POST']],
  [/^v1\/posts\/schedule$/, ['POST']],
  [/^v1\/posts\/scheduled$/, ['GET']],
  [/^v1\/posts\/scheduled\/[a-zA-Z0-9-]+$/, ['DELETE']],
  [/^v1\/media\/upload$/, ['POST']],
  [/^v1\/media\/[a-zA-Z0-9-]+\/content$/, ['GET']],
  [/^v1\/media\/[a-zA-Z0-9-]+$/, ['GET', 'PUT', 'DELETE']],
  [/^v1\/(keywords|bookmarks|drafts)$/, ['GET', 'POST']],
  [/^v1\/keywords\/[a-zA-Z0-9-]+$/, ['PUT', 'DELETE']],
  [/^v1\/bookmarks\/[a-zA-Z0-9-]+$/, ['DELETE']],
  [/^v1\/drafts\/[a-zA-Z0-9-]+$/, ['PUT', 'DELETE']],
  [/^v1\/preferences$/, ['GET', 'PATCH']],
  [/^v1\/settings\/test-connection$/, ['POST']],
  [/^v1\/settings\/credentials$/, ['GET']],
  [/^v1\/settings\/credentials\/(twitterapi_io|x_official)$/, ['GET', 'PUT', 'DELETE']],
  [/^v1\/settings\/oauth\/x$/, ['GET', 'PUT', 'DELETE']],
  [/^v1\/settings\/oauth\/x\/start$/, ['POST']],
  [/^v1\/settings\/ai$/, ['GET', 'PUT', 'DELETE']],
  [/^v1\/settings\/ai\/models$/, ['GET']],
  [/^v1\/settings\/ai\/test$/, ['POST']],
  [/^v1\/settings\/search$/, ['GET', 'PUT']],
  [/^v1\/settings\/search\/(deepseek|tavily|exa|brave)$/, ['DELETE']],
  [/^v1\/settings\/search\/test$/, ['POST']],
  [/^v1\/automation\/plans$/, ['GET', 'POST']],
  [/^v1\/automation\/plans\/[a-zA-Z0-9-]+$/, ['PUT', 'DELETE']],
  [/^v1\/automation\/plans\/[a-zA-Z0-9-]+\/(preview-day|trial|generate-day)$/, ['POST']],
  [/^v1\/automation\/runs$/, ['GET']],
  [/^v1\/automation\/runs\/[a-zA-Z0-9-]+$/, ['PATCH']],
  [/^v1\/automation\/runs\/[a-zA-Z0-9-]+\/skip$/, ['POST']],
  [/^v1\/automation\/runs\/[a-zA-Z0-9-]+\/approve$/, ['POST']],
];

function failure(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function boundedBody(request: Request, maximum = MAX_BODY_BYTES): Promise<Uint8Array | undefined> {
  if (!request.body) return undefined;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maximum) { await reader.cancel(); throw new RangeError('Body too large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const buffer = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength; }
  return length ? buffer : undefined;
}

export async function proxyRequest(request: Request, segments: string[], options: { baseUrl?: string; fetcher?: typeof fetch } = {}) {
  if (segments.some(segment => !/^[a-zA-Z0-9_-]+$/.test(segment))) return failure(404, 'NOT_FOUND', '接口不存在');
  const path = segments.join('/');
  const rule = paths.find(([pattern]) => pattern.test(path));
  if (!rule) return failure(404, 'NOT_FOUND', '接口不存在');
  if (!rule[1].includes(request.method)) return failure(405, 'METHOD_NOT_ALLOWED', '请求方法不支持');
  const mutating = !['GET', 'HEAD'].includes(request.method);
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  // Next may use localhost in Request.url while preserving the browser's
  // original Host header. Do not use client-supplied X-Forwarded-Host here.
  const requestUrl = new URL(request.url);
  const host = request.headers.get('host') ?? requestUrl.host;
  let sameOrigin = false;
  try {
    const supplied = new URL(origin ?? '');
    sameOrigin = supplied.origin === origin && ['http:', 'https:'].includes(supplied.protocol)
      && supplied.host.toLowerCase() === host.toLowerCase();
  } catch { /* A missing or malformed Origin cannot authorize a write. */ }
  // Reads can spend API credits too, including a top-level navigation carrying
  // a SameSite=Lax cookie. The web proxy serves only same-origin requests.
  if (site === 'cross-site' || site === 'same-site' || (mutating && !sameOrigin)) {
    return failure(403, 'INVALID_ORIGIN', '请求来源不受信任，请刷新后重试');
  }
  let base: URL;
  try {
    base = new URL(options.baseUrl ?? process.env.API_BASE_URL ?? 'http://127.0.0.1:4000');
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw new Error('Invalid base URL');
  } catch { return failure(503, 'API_UNAVAILABLE', 'API 服务地址未正确配置'); }
  let body: Uint8Array | undefined;
  const upload = path === 'v1/media/upload';
  try { if (mutating) body = await boundedBody(request, upload ? MAX_UPLOAD_BYTES : MAX_BODY_BYTES); }
  catch { return failure(413, 'BODY_TOO_LARGE', '请求内容过大'); }
  const contentType = request.headers.get('content-type')?.split(';')[0]?.trim();
  if (body?.byteLength && contentType !== (upload ? 'multipart/form-data' : 'application/json')) {
    return failure(415, 'UNSUPPORTED_MEDIA_TYPE', upload ? '请选择要上传的图片' : '请使用 JSON 请求');
  }
  const headers = new Headers();
  for (const name of ['cookie', 'origin', 'sec-fetch-site', 'content-type']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  try {
    const upstream = new URL(`/api/${path}`, base);
    upstream.search = new URL(request.url).search;
    const response = await (options.fetcher ?? fetch)(upstream, {
      method: request.method, headers, body: body as BodyInit | undefined,
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(/^v1\/automation\/plans\/[^/]+\/generate-day$/.test(path) ? 900_000 : /^v1\/automation\/plans\/[^/]+\/trial$/.test(path) ? 600_000 : path === 'v1/posts/publish' ? 120_000 : /^v1\/settings\/(ai|search)\/test$/.test(path) ? 120_000 : 30_000),
    });
    const outgoing = new Headers({ 'Cache-Control': 'no-store' });
    for (const name of ['content-type', 'content-disposition', 'x-content-type-options', 'retry-after', 'www-authenticate']) {
      const value = response.headers.get(name); if (value) outgoing.set(name, value);
    }
    for (const cookie of response.headers.getSetCookie()) outgoing.append('Set-Cookie', cookie);
    return new Response(response.body, { status: response.status, headers: outgoing });
  } catch { return failure(503, 'API_UNAVAILABLE', 'API 服务暂时不可用，请稍后重试'); }
}
