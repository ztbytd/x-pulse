import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const probe = createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const token = 'local-smoke-test-token-'.repeat(3);
const child = spawn(process.execPath, ['apps/api/dist/server.js'], {
  cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, MOCK_MODE: 'true', STORAGE_MODE: process.env.SMOKE_STORAGE_MODE ?? 'memory', HOST: '127.0.0.1', PORT: String(port), ADMIN_TOKEN: token },
});
let output = '';
for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output = (output + data).slice(-3000); });
const base = `http://127.0.0.1:${port}`;
async function request(path, body) {
  const response = await fetch(`${base}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200, `${path} returned ${response.status}`);
  return response.json();
}

try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`API exited before readiness: ${output}`);
    try { const health = await request('/health'); ready = health.mode === 'mock'; } catch { /* retry startup */ }
    if (ready) break;
    await delay(100);
  }
  assert(ready, `API did not start: ${output}`);
  assert.equal((await fetch(`${base}/api/v1/hot/posts`)).status, 401);
  const first = await request('/api/v1/hot/posts?limit=10&minLikes=100');
  const second = await request('/api/v1/hot/posts?limit=10&minLikes=100');
  assert.equal(first.posts.length, 10);
  assert.equal(first.meta.mode, 'mock');
  assert.equal(second.meta.fromCache, true);
  assert.equal(second.meta.estimatedCostUsd, 0);
  const body = { content: 'X-Pulse local smoke fixture', idempotencyKey: `smoke-${crypto.randomUUID()}` };
  const published = await request('/api/v1/posts/publish', body);
  const retried = await request('/api/v1/posts/publish', body);
  assert.equal(published.task.status, 'published');
  assert.equal(published.task.mode, 'mock');
  assert.equal(retried.task.publishedTweetId, published.task.publishedTweetId);
  const summary = await request('/api/v1/billing/summary');
  assert.equal(summary.estimatedCostUsd, 0);
  assert.equal(summary.mode, 'mock');
  console.log(`HTTP smoke passed (${process.env.SMOKE_STORAGE_MODE ?? 'memory'} storage): health, auth, feed cache, idempotent publish, billing.`);
} finally {
  child.kill();
  await Promise.race([once(child, 'exit'), delay(3000)]);
}
