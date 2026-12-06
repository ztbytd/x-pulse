import assert from 'node:assert/strict';
import https from 'node:https';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

// This fixture is intentionally restricted to an explicitly selected Mock deployment.
if (process.env.TEST_ALLOW_DISPOSABLE_DATA !== 'true') throw new Error('Set TEST_ALLOW_DISPOSABLE_DATA=true for an isolated, disposable Mock deployment. This fixture replaces test credentials and creates durable test records.');
const base = new URL(process.env.TEST_BASE_URL ?? 'https://localhost:18443');
if (base.protocol !== 'https:') throw new Error('TEST_BASE_URL must use HTTPS');
const ca = process.env.TEST_CA_FILE ? readFileSync(process.env.TEST_CA_FILE) : undefined;
const login = JSON.parse(readFileSync(process.env.TEST_LOGIN_FILE, 'utf8'));
if (process.env.TEST_HTTP_BASE_URL) {
  const redirect = await fetch(new URL('/login?verification=1', process.env.TEST_HTTP_BASE_URL), { redirect: 'manual', signal: AbortSignal.timeout(5000) });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), new URL('/login?verification=1', base).href);
}
let cookie = '';
async function request(path, { method = 'GET', body, headers = {}, authenticated = true } = {}) {
  const payload = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  const response = await new Promise((resolve, reject) => {
    const req = https.request(new URL(path, base), { method, ca, timeout: 150_000, headers: {
      Origin: base.origin, ...(authenticated && cookie ? { Cookie: cookie } : {}),
      ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}), ...headers,
    } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => req.destroy(new Error('Request timeout')));
    req.on('error', reject); req.end(payload);
  });
  return { ...response, json: () => JSON.parse(response.bytes.toString('utf8')) };
}
const api = '/api/backend/v1';
assert.equal((await request('/login', { authenticated: false })).status, 200);
assert.equal((await request(`${api}/hot/posts`, { authenticated: false })).status, 401);
assert.equal((await request(`${api}/auth/login`, { method: 'POST', body: { ...login, password: 'invalid-verification-password' }, authenticated: false })).status, 401);
const signedIn = await request(`${api}/auth/login`, { method: 'POST', body: login, authenticated: false });
assert.equal(signedIn.status, 200);
const setCookie = signedIn.headers['set-cookie']?.[0] ?? '';
assert.match(setCookie, /HttpOnly/i); assert.match(setCookie, /Secure/i); assert.match(setCookie, /SameSite=Lax/i);
cookie = setCookie.split(';')[0];
assert.equal(signedIn.json().mode, 'mock', 'This script must only run against Mock deployments');
if (process.env.TEST_RECHECK_FILE) {
  const previous = JSON.parse(readFileSync(process.env.TEST_RECHECK_FILE, 'utf8'));
  assert((await request(`${api}/drafts`)).json().drafts.some(row => row.id === previous.draftId));
  assert.equal((await request(`${api}/media/${previous.mediaId}/content`)).status, 200);
  assert.equal((await request(`${api}/posts/publish`, { method: 'POST', body: previous.publishBody })).json().task.id, previous.taskId);
  const scheduled = (await request(`${api}/posts/scheduled`)).json().scheduled.find(row => row.id === previous.scheduledId);
  assert.equal(scheduled?.status, 'completed');
  const tasks = (await request(`${api}/posts/tasks`)).json().tasks;
  assert.equal(tasks.filter(row => row.idempotencyKey === `scheduled-${previous.scheduledId}`).length, 1);
  await request(`${api}/hot/posts?limit=10&minLikes=100`);
  const durations = [];
  for (let batch = 0; batch < 10; batch++) {
    await Promise.all(Array.from({ length: 10 }, async () => {
      const start = performance.now();
      const response = await request(`${api}/hot/posts?limit=10&minLikes=100`);
      assert.equal(response.status, 200); assert.equal(response.json().meta.fromCache, true);
      durations.push(performance.now() - start);
    }));
  }
  durations.sort((a, b) => a - b);
  console.log(`Production restart and cached concurrency checks passed (100 requests / concurrency 10; p50=${durations[49].toFixed(1)}ms, p95=${durations[94].toFixed(1)}ms).`);
  assert.equal((await request(`${api}/auth/logout`, { method: 'POST' })).status, 200);
  process.exit(0);
}
assert.equal((await request(`${api}/hot/posts`, { headers: { Origin: 'https://untrusted.invalid', 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
const first = await request(`${api}/hot/posts?limit=10&minLikes=100`);
assert.equal(first.status, 200); assert.equal(first.json().posts.length, 10);
assert.equal((await request(`${api}/hot/posts?limit=10&minLikes=100`)).json().meta.fromCache, true);
const boundary = `xpulse-${randomUUID()}`;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWOITnjwH4QZYAwAWOIKaedAoIcAAAAASUVORK5CYII=', 'base64');
const multipart = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="fixture.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
const uploaded = await request(`${api}/media/upload`, { method: 'POST', body: multipart, headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` } });
assert.equal(uploaded.status, 201);
const media = uploaded.json().media;
assert.equal((await request(`${api}/media/${media.id}`, { method: 'PUT', body: { alt: 'Production verification fixture' } })).status, 200);
const preview = await request(`${api}/media/${media.id}/content`);
assert.equal(preview.status, 200); assert.deepEqual(preview.bytes, png); assert.equal(preview.headers['x-content-type-options'], 'nosniff');
const content = `TLS production verification ${randomUUID()}`;
const drafted = await request(`${api}/drafts`, { method: 'POST', body: { content, mediaIds: [media.id] } });
assert.equal(drafted.status, 201);
assert.equal((await request(`${api}/media/${media.id}`, { method: 'DELETE' })).status, 409);
const fakeKey = `verification-never-used-${randomUUID()}`;
const saved = await request(`${api}/settings/credentials/twitterapi_io`, { method: 'PUT', body: { credentials: { apiKey: fakeKey } } });
assert.equal(saved.status, 200); assert(!saved.bytes.includes(Buffer.from(fakeKey)));
const credentialStatus = await request(`${api}/settings/credentials`);
assert(!credentialStatus.bytes.includes(Buffer.from(fakeKey)));
const connection = await request(`${api}/settings/test-connection`, { method: 'POST', body: { provider: 'twitterapi_io' } });
assert.equal(connection.status, 200); assert.equal(connection.json().verified, false);
assert.equal((await request(`${api}/settings/credentials/twitterapi_io`, { method: 'DELETE', body: { confirm: true } })).status, 200);
const publishBody = { content: `${content} immediate`, idempotencyKey: `production-${randomUUID()}`, mediaIds: [media.id] };
const published = await request(`${api}/posts/publish`, { method: 'POST', body: publishBody });
assert.equal(published.status, 200); assert.equal(published.json().task.status, 'published');
assert.equal((await request(`${api}/posts/publish`, { method: 'POST', body: publishBody })).json().task.id, published.json().task.id);
const scheduled = await request(`${api}/posts/schedule`, { method: 'POST', body: {
  content: `${content} queued`, mediaIds: [media.id], idempotencyKey: `production-scheduled-${randomUUID()}`,
  scheduledAt: new Date(Date.now() + 5000).toISOString(),
} });
assert.equal(scheduled.status, 201);
const scheduledId = scheduled.json().scheduled.id;
console.log('Production smoke queued a durable Mock publication; waiting for its worker.');
let completed = false;
for (let i = 0; i < 90; i++) {
  const listing = await request(`${api}/posts/scheduled`);
  const row = listing.json().scheduled.find(row => row.id === scheduledId);
  if (row?.status === 'completed') { completed = true; break; }
  assert(!['failed', 'uncertain'].includes(row?.status), 'Scheduled publication failed');
  await delay(1000);
}
assert(completed, 'Worker did not complete scheduled publication');
const tasks = (await request(`${api}/posts/tasks`)).json().tasks;
assert.equal(tasks.filter(row => row.idempotencyKey === `scheduled-${scheduledId}`).length, 1);
const summary = (await request(`${api}/billing/summary`)).json();
assert.equal(summary.mode, 'mock'); assert.equal(summary.estimatedCostUsd, 0);
if (process.env.TEST_RESULT_FILE) writeFileSync(process.env.TEST_RESULT_FILE, JSON.stringify({ scheduledId, draftId: drafted.json().draft.id, mediaId: media.id, publishBody, taskId: published.json().task.id }));
assert.equal((await request(`${api}/auth/logout`, { method: 'POST' })).status, 200);
assert.equal((await request(`${api}/posts/tasks`)).status, 401);
console.log('Production TLS smoke passed: HTTPS login/cookies, origin checks, cached feed, media/ALT/reference protection, encrypted credential lifecycle, idempotent publish, durable worker execution, zero Mock fees, and revoked logout.');
