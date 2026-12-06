#!/usr/bin/env node
/**
 * Standalone, opt-in acceptance against an already deployed Mock instance.
 * XPULSE_ACCESS_FILE: local JSON { url: "https://host/x-pulse", username, password }
 * XPULSE_EXPECTED_REVISION: complete 40-character Git revision.
 * Run `node scripts/remote-acceptance.mjs --check` without reading credentials,
 * launching a browser, or contacting a server. Normal runs leave only this run's
 * marked Mock publication/schedule history and its image/draft as acceptance evidence.
 * No traces, HTML reports, screenshots, credentials, or storage state are written.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../package.json', import.meta.url));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWOITnjwH4QZYAwAWOIKaedAoIcAAAAASUVORK5CYII=', 'base64');
const args = process.argv.slice(2);
let access;
let browser;
let context;
let page;
let stage = 'configuration';
let applicationAllowed = false;
let verifiedMock = false;
let ownTopicId;
let ownScheduleId;
const passed = [];

function pass(label) {
  passed.push(label);
  process.stdout.write(`PASS ${label}\n`);
}

function configuration() {
  const file = process.env.XPULSE_ACCESS_FILE;
  if (!file) throw new Error('XPULSE_ACCESS_FILE is required');
  let value;
  try { value = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('XPULSE_ACCESS_FILE must be a readable JSON file'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || typeof value.url !== 'string' || typeof value.username !== 'string' || !value.username
    || typeof value.password !== 'string' || !value.password) {
    throw new Error('Access JSON requires url, username, and password strings');
  }
  // Set this before validating the URL so all subsequent errors can be redacted.
  access = value;
  let base;
  try { base = new URL(value.url); }
  catch { throw new Error('Access URL must be a valid HTTPS application URL'); }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash
    || !['/x-pulse', '/x-pulse/'].includes(base.pathname)) {
    throw new Error('Access URL must be HTTPS with the /x-pulse application path and no credentials, query, or fragment');
  }
  const revision = process.env.XPULSE_EXPECTED_REVISION;
  if (!revision || !/^[a-f0-9]{40}$/i.test(revision)) {
    throw new Error('XPULSE_EXPECTED_REVISION must be a complete 40-character Git revision');
  }
  return { origin: base.origin, basePath: '/x-pulse', revision: revision.toLowerCase() };
}

function redact(error) {
  let message = error instanceof Error ? error.message : 'Unknown acceptance failure';
  for (const secret of [access?.password, access?.username]) {
    if (!secret) continue;
    const variants = new Set([secret, JSON.stringify(secret).slice(1, -1), encodeURIComponent(secret)]);
    for (const variant of variants) if (variant) message = message.split(variant).join('<redacted>');
  }
  // Error messages can contain request headers or a cookie, even without tracing.
  message = message.replace(/xpulse_session=[^\s;"']+/gi, 'xpulse_session=<redacted>')
    .replace(/Bearer\s+[^\s"']+/gi, 'Bearer <redacted>');
  return message.slice(0, 4000);
}

async function main() {
  if (args.length === 1 && args[0] === '--check') {
    const { chromium, expect, request } = require('@playwright/test');
    assert.equal(typeof chromium.launch, 'function');
    assert.equal(typeof expect.poll, 'function');
    assert.equal(typeof request.newContext, 'function');
    assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG');
    process.stdout.write('CHECK passed: script parsed, Playwright resolved, PNG fixture ready; no access file read or network used.\n');
    return;
  }
  if (args.length) throw new Error('Usage: node scripts/remote-acceptance.mjs [--check]');
  const { origin, basePath, revision } = configuration();
  const { chromium, expect, request } = require('@playwright/test');
  const appUrl = path => `${origin}${basePath}${path}`;
  const apiUrl = path => appUrl(`/api/backend/v1${path}`);
  const sameOriginHeaders = { Origin: origin, 'Sec-Fetch-Site': 'same-origin' };
  const run = `remote-acceptance-${randomUUID()}`;
  const ownContent = `${run} image draft`;
  const ownAlt = `${run} purple square`;
  const escapedRequests = [];
  const externalRequests = [];

  const configuredExecutable = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const chromeCandidates = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    process.env.LOCALAPPDATA ? `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe` : '',
  ];
  let executablePath;
  if (configuredExecutable) {
    if (!existsSync(configuredExecutable)) throw new Error('PLAYWRIGHT_EXECUTABLE_PATH does not exist');
    executablePath = configuredExecutable;
  } else if (process.platform === 'win32') {
    executablePath = chromeCandidates.find(candidate => candidate && existsSync(candidate));
    if (!executablePath) throw new Error('Installed Google Chrome is required on Windows, or set PLAYWRIGHT_EXECUTABLE_PATH');
  }
  stage = 'browser launch';
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  context = await browser.newContext({ ignoreHTTPSErrors: false, viewport: { width: 1440, height: 1000 } });
  context.setDefaultTimeout(20_000);
  context.setDefaultNavigationTimeout(30_000);
  // Prevent pre-verification feed reads during the login redirect. Browser
  // requests also stay on this origin; no external images or resources are loaded.
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['http:', 'https:'].includes(url.protocol)) return route.continue();
    if (url.origin !== origin) {
      externalRequests.push(`${url.origin}${url.pathname}`);
      return route.abort('blockedbyclient');
    }
    if (url.pathname.startsWith('/_next/') || url.pathname.startsWith('/api/backend/')) {
      escapedRequests.push(url.pathname);
      return route.abort('blockedbyclient');
    }
    if (!applicationAllowed && url.pathname.startsWith(`${basePath}/api/backend/`)
      && ![`${basePath}/api/backend/v1/auth/session`, `${basePath}/api/backend/v1/auth/login`].includes(url.pathname)) {
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  page = await context.newPage();
  page.on('dialog', dialog => dialog.accept());

  async function getJson(path) {
    const response = await page.request.get(apiUrl(path), { headers: sameOriginHeaders, timeout: 30_000 });
    assert.equal(response.status(), 200, `GET ${path} status`);
    return response.json();
  }
  async function assertMockSession() {
    const session = await getJson('/auth/session');
    assert.equal(session.authenticated, true, 'Authenticated browser session');
    assert.equal(session.mode, 'mock', 'Remote acceptance requires Mock mode');
    assert.equal(session.demoAvailable, false, 'Remote deployment must disable demo login');
    assert.equal(session.user?.username, access.username, 'Configured administrator session');
    return session;
  }
  async function ownTasks(key) {
    const rows = await getJson('/posts/tasks');
    assert.equal(rows.mode, 'mock');
    return rows.tasks.filter(task => task.idempotencyKey === key);
  }
  const apiResponse = (response, path, method) => new URL(response.url()).pathname === `${basePath}/api/backend/v1${path}` && response.request().method() === method;

  stage = 'configured administrator login';
  await page.goto(appUrl('/login'));
  await page.getByRole('textbox', { name: '管理员账号', exact: true }).fill(access.username);
  await page.getByLabel('密码', { exact: true }).fill(access.password);
  const loginResponse = page.waitForResponse(response => apiResponse(response, '/auth/login', 'POST'));
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  assert.equal((await loginResponse).status(), 200, 'Administrator login status');
  // This is the first non-login API call made by this script. The UI's remaining
  // API traffic is still blocked until the explicit Mock guard succeeds.
  await assertMockSession();
  verifiedMock = true;
  applicationAllowed = true;
  pass('authenticated Mock deployment with demo login disabled');

  stage = 'session cookie isolation';
  const cookie = (await context.cookies(appUrl('/hot'))).find(item => item.name === 'xpulse_session');
  assert.ok(cookie, 'Session cookie exists');
  assert.equal(cookie.secure, true, 'Secure session cookie');
  assert.equal(cookie.httpOnly, true, 'HttpOnly session cookie');
  assert.equal(cookie.sameSite, 'Lax', 'SameSite=Lax session cookie');
  assert.equal(cookie.path, basePath, 'Cookie is isolated to /x-pulse');
  const revokedCookie = `xpulse_session=${cookie.value}`;
  pass('Secure HttpOnly Lax cookie isolated to application path');

  stage = 'release identity';
  const releaseResponse = await page.request.get(appUrl('/release.json'), { timeout: 30_000 });
  assert.equal(releaseResponse.status(), 200, 'Release metadata status');
  const release = await releaseResponse.json();
  assert.equal(release.revision, revision, 'Deployed full revision');
  assert.equal(release.sourceDirty, false, 'Deployed source must be clean');
  assert.equal(release.basePath, basePath, 'Release application base path');
  const settings = await getJson('/settings');
  assert.equal(settings.mode, 'mock');
  for (const feature of ['media', 'scheduling', 'drafts']) assert.equal(settings.capabilities?.[feature], true, `${feature} capability`);
  pass(`clean release ${revision}`);

  stage = 'cross-site GET rejection';
  const crossSite = await page.request.get(apiUrl('/hot/posts?forceRefresh=true'), {
    headers: { Origin: 'https://remote-acceptance.invalid', 'Sec-Fetch-Site': 'cross-site' },
  });
  assert.equal(crossSite.status(), 403, 'Cross-site GET must be rejected');
  await assertMockSession();
  pass('cross-site paid GET blocked without ending the session');

  stage = 'five page navigation and deep reload';
  await page.goto(appUrl('/hot'));
  for (const [path, title] of [
    ['hot', '热门榜单'], ['search', '关键词雷达'], ['billing', '费用与配额'],
    ['settings', '系统设置'], ['compose', '发帖工作台'],
  ]) {
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: title, exact: true }).click();
    await expect(page).toHaveURL(appUrl(`/${path}`));
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(appUrl(`/${path}`));
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  }
  pass('five workspace routes and direct deep reloads');

  stage = 'real image upload preview ALT and durable draft';
  await assertMockSession();
  const uploadResponse = page.waitForResponse(response => apiResponse(response, '/media/upload', 'POST'));
  await page.getByLabel('选择帖子图片', { exact: true }).setInputFiles({ name: `${run}.png`, mimeType: 'image/png', buffer: png });
  const upload = await uploadResponse;
  assert.equal(upload.status(), 201, 'Actual PNG upload status');
  const { media: uploadedMedia, mode: uploadMode } = await upload.json();
  assert.equal(uploadMode, 'mock');
  assert.equal(uploadedMedia.mimeType, 'image/png');
  await expect(page.locator('.media-attachment')).toHaveCount(1);
  const preview = page.locator('.media-attachment > img');
  await expect(preview).toHaveAttribute('src', `${basePath}/api/backend/v1/media/${uploadedMedia.id}/content`);
  await expect.poll(() => preview.evaluate(image => image.complete && image.naturalWidth > 0), { timeout: 20_000 }).toBe(true);
  const altResponse = page.waitForResponse(response => apiResponse(response, `/media/${uploadedMedia.id}`, 'PUT'));
  await page.getByLabel('图片1替代文本', { exact: true }).fill(ownAlt);
  await page.getByLabel('图片1替代文本', { exact: true }).press('Tab');
  const altSaved = await altResponse;
  assert.equal(altSaved.status(), 200, 'ALT save status');
  const { media: mediaWithAlt } = await altSaved.json();
  assert.equal(mediaWithAlt.alt, ownAlt);
  await expect(preview).toHaveAttribute('alt', ownAlt);
  await page.getByRole('textbox', { name: '帖子正文', exact: true }).fill(ownContent);
  const draftResponse = page.waitForResponse(response => apiResponse(response, '/drafts', 'POST'));
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  const draftSaved = await draftResponse;
  assert.equal(draftSaved.status(), 201, 'New draft save status');
  const { draft } = await draftSaved.json();
  assert.equal(draft.content, ownContent);
  assert.deepEqual(draft.mediaIds, [uploadedMedia.id]);
  await page.reload();
  await expect(page.getByRole('textbox', { name: '帖子正文', exact: true })).toHaveValue(ownContent);
  await expect(page.getByLabel('图片1替代文本', { exact: true })).toHaveValue(ownAlt);
  await expect.poll(() => page.locator('.media-attachment > img').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  const storedDraft = (await getJson('/drafts')).drafts.find(item => item.id === draft.id);
  assert.equal(storedDraft?.content, ownContent);
  assert.deepEqual(storedDraft?.mediaIds, [uploadedMedia.id]);
  pass('decoded PNG upload preview ALT and persistent new draft');

  stage = 'Mock image publication and idempotent replay';
  await assertMockSession();
  const publishResponse = page.waitForResponse(response => apiResponse(response, '/posts/publish', 'POST'));
  await page.getByRole('button', { name: '演示发布', exact: true }).click();
  const publishedResponse = await publishResponse;
  assert.equal(publishedResponse.status(), 200, 'Mock publish status');
  const publishBody = publishedResponse.request().postDataJSON();
  const published = await publishedResponse.json();
  assert.equal(published.mode, 'mock');
  assert.equal(published.task.status, 'published');
  assert.equal(published.task.content, ownContent);
  assert.equal(published.task.estimatedCostMicros, 0, 'Mock publication has zero cost');
  assert.deepEqual(published.task.mediaIds, [uploadedMedia.id]);
  const replayResponse = await page.request.post(apiUrl('/posts/publish'), { headers: sameOriginHeaders, data: publishBody });
  assert.equal(replayResponse.status(), 200, 'Publish replay status');
  const replayed = await replayResponse.json();
  assert.equal(replayed.mode, 'mock');
  assert.equal(replayed.task.id, published.task.id);
  assert.equal(replayed.task.publishedTweetId, published.task.publishedTweetId);
  const immediateTasks = await ownTasks(publishBody.idempotencyKey);
  assert.equal(immediateTasks.length, 1, 'Exactly one task for the publication key');
  assert.equal(immediateTasks[0].status, 'published');
  await page.reload();
  await expect(page.getByRole('button', { name: '已提交 · 查看记录', exact: true })).toBeDisabled();
  pass('Mock image publication replay keeps one published task');

  stage = 'create and delete this run topic';
  await assertMockSession();
  await page.goto(appUrl('/search'));
  await page.getByRole('textbox', { name: '搜索关键词', exact: true }).fill(run);
  const topicResponse = page.waitForResponse(response => apiResponse(response, '/keywords', 'POST'));
  await page.getByRole('button', { name: '保存专题', exact: true }).click();
  const topicCreated = await topicResponse;
  assert.equal(topicCreated.status(), 201, 'New topic creation status');
  const { keyword } = await topicCreated.json();
  assert.equal(keyword.keyword, run);
  assert.equal(keyword.mode, 'mock');
  ownTopicId = keyword.id;
  const removeTopic = page.getByRole('button', { name: `删除专题 ${run}`, exact: true });
  await expect(removeTopic).toBeVisible();
  const deleteTopicResponse = page.waitForResponse(response => apiResponse(response, `/keywords/${ownTopicId}`, 'DELETE'));
  await removeTopic.click();
  assert.equal((await deleteTopicResponse).status(), 204, 'Own topic deletion status');
  await expect(removeTopic).toHaveCount(0);
  assert.equal((await getJson('/keywords')).keywords.some(item => item.id === ownTopicId), false);
  ownTopicId = undefined;
  pass('new marked topic created and deleted through the UI');

  stage = 'scheduled Mock publication completes exactly once';
  await assertMockSession();
  const scheduleBody = {
    content: `${run} scheduled`, idempotencyKey: `${run}-schedule`,
    allowUrl: false, splitUrlToReply: false, scheduledAt: new Date(Date.now() + 8000).toISOString(),
  };
  const scheduleResponse = await page.request.post(apiUrl('/posts/schedule'), { headers: sameOriginHeaders, data: scheduleBody });
  assert.equal(scheduleResponse.status(), 201, 'New schedule status');
  const schedule = await scheduleResponse.json();
  assert.equal(schedule.mode, 'mock');
  assert.equal(schedule.scheduled.content, scheduleBody.content);
  ownScheduleId = schedule.scheduled.id;
  const scheduleReplay = await page.request.post(apiUrl('/posts/schedule'), { headers: sameOriginHeaders, data: scheduleBody });
  assert.equal(scheduleReplay.status(), 201, 'Schedule replay status');
  assert.equal((await scheduleReplay.json()).scheduled.id, ownScheduleId);
  await expect.poll(async () => {
    const rows = await getJson('/posts/scheduled');
    assert.equal(rows.mode, 'mock');
    return rows.scheduled.find(item => item.id === ownScheduleId)?.status;
  }, { timeout: 100_000, intervals: [1000, 2000, 2000], message: 'Own scheduled Mock task must complete' }).toBe('completed');
  const scheduledRow = (await getJson('/posts/scheduled')).scheduled.find(item => item.id === ownScheduleId);
  const scheduledTasks = await ownTasks(`scheduled-${ownScheduleId}`);
  assert.equal(scheduledTasks.length, 1, 'Exactly one task for scheduled publication');
  assert.equal(scheduledTasks[0].status, 'published');
  assert.equal(scheduledTasks[0].content, scheduleBody.content);
  assert.equal(scheduledTasks[0].id, scheduledRow.publishedTaskId);
  assert.equal(scheduledTasks[0].estimatedCostMicros, 0);
  const completeReplay = await page.request.post(apiUrl('/posts/schedule'), { headers: sameOriginHeaders, data: scheduleBody });
  assert.equal(completeReplay.status(), 201, 'Completed schedule replay status');
  const completed = (await completeReplay.json()).scheduled;
  assert.equal(completed.id, ownScheduleId);
  assert.equal(completed.status, 'completed');
  assert.equal(completed.publishedTaskId, scheduledRow.publishedTaskId);
  // Cross a normal 15-second reconciliation interval, then prove the replay
  // did not create a second persistent task or change the published result.
  await new Promise(resolve => setTimeout(resolve, 20_000));
  const stableTasks = await ownTasks(`scheduled-${ownScheduleId}`);
  assert.equal(stableTasks.length, 1);
  assert.equal(stableTasks[0].id, scheduledRow.publishedTaskId);
  assert.equal(stableTasks[0].publishedTweetId, scheduledTasks[0].publishedTweetId);
  const stableSchedule = (await getJson('/posts/scheduled')).scheduled.find(item => item.id === ownScheduleId);
  assert.equal(stableSchedule.status, 'completed');
  assert.equal(stableSchedule.publishedTaskId, scheduledRow.publishedTaskId);
  ownScheduleId = undefined;
  pass('due Mock schedule and completed replay retain one published task');

  stage = 'subpath and same-origin request boundaries';
  assert.deepEqual(escapedRequests, [], 'No API or Next asset escaped the application path');
  assert.deepEqual(externalRequests, [], 'No external browser requests');
  pass('browser API assets and images remain inside the application origin and path');

  stage = 'logout cookie clearing and server revocation';
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(page).toHaveURL(appUrl('/login'));
  assert.equal((await context.cookies(appUrl('/hot'))).some(item => item.name === 'xpulse_session'), false);
  const sessionAfterLogout = await getJson('/auth/session');
  assert.equal(sessionAfterLogout.authenticated, false);
  assert.equal((await page.request.get(apiUrl('/posts/tasks'), { headers: sameOriginHeaders })).status(), 401);
  const oldSession = await request.newContext({ ignoreHTTPSErrors: false });
  try {
    const oldSessionResponse = await oldSession.get(apiUrl('/posts/tasks'), { headers: { ...sameOriginHeaders, Cookie: revokedCookie }, timeout: 30_000 });
    assert.equal(oldSessionResponse.status(), 401, 'Logged-out signed cookie must remain revoked');
  } finally { await oldSession.dispose(); }
  await page.goto(appUrl('/compose'));
  await expect(page).toHaveURL(appUrl('/login'));
  pass('logout clears the scoped cookie and revokes its previous value');
  process.stdout.write(`REMOTE ACCEPTANCE passed: ${passed.length} checks; revision ${revision}\n`);
}

try {
  await main();
} catch (error) {
  process.exitCode = 1;
  process.stderr.write(`REMOTE ACCEPTANCE failed at ${stage}: ${redact(error)}\n`);
  // No screenshot, trace, or report can capture the login form or request body.
  // Best-effort cleanup targets only IDs returned by this run, after rechecking
  // Mock mode. Published histories and their referenced images remain intact.
  if (verifiedMock && page && access && (ownTopicId || ownScheduleId)) {
    try {
      const base = new URL(access.url);
      const api = path => `${base.origin}/x-pulse/api/backend/v1${path}`;
      const headers = { Origin: base.origin, 'Sec-Fetch-Site': 'same-origin' };
      const response = await page.request.get(api('/auth/session'), { headers, timeout: 10_000 });
      const session = response.status() === 200 ? await response.json() : null;
      if (session?.authenticated && session.mode === 'mock' && session.demoAvailable === false) {
        if (ownTopicId) await page.request.delete(api(`/keywords/${ownTopicId}`), { headers, timeout: 10_000 });
        if (ownScheduleId) {
          const rows = await page.request.get(api('/posts/scheduled'), { headers, timeout: 10_000 });
          const own = rows.status() === 200 ? (await rows.json()).scheduled.find(item => item.id === ownScheduleId) : null;
          if (own && ['scheduled', 'blocked'].includes(own.status)) {
            await page.request.delete(api(`/posts/scheduled/${ownScheduleId}`), { headers, timeout: 10_000 });
          }
        }
      }
    } catch { /* Do not retry an unknown write, or log response bodies/cookies. */ }
  }
} finally {
  if (browser) await browser.close().catch(() => undefined);
}
