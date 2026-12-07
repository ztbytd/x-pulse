import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
const requireFromCore = createRequire(new URL('../../packages/core/package.json', import.meta.url));

test('keeps navigation, release identity, media and signed sessions inside the Caddy application prefix', async ({ page, context }) => {
  page.on('dialog', dialog => dialog.accept());
  const escapedAssets: string[] = [];
  page.on('request', request => { const url = new URL(request.url()); if (url.host === '127.0.0.1:3111' && (url.pathname.startsWith('/_next/') || url.pathname.startsWith('/api/backend/'))) escapedAssets.push(url.pathname); });
  await page.goto('/x-pulse/');
  await expect(page).toHaveURL(/\/x-pulse\/login$/);
  await page.getByRole('textbox', { name: '管理员账号', exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('xpulse-demo');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page).toHaveURL(/\/x-pulse\/hot$/);
  const sessionCookie = (await context.cookies()).find(cookie => cookie.name === 'xpulse_session');
  expect(sessionCookie).toMatchObject({ path: '/x-pulse', httpOnly: true });
  const release = await page.request.get('/x-pulse/release.json');
  expect(release.status()).toBe(200); expect((await release.json()).basePath).toBe('/x-pulse');
  for (const [label, path] of [['关键词雷达', 'search'], ['自动发帖', 'automation'], ['费用与配额', 'billing'], ['系统设置', 'settings'], ['发帖工作台', 'compose']]) {
    await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/x-pulse/${path}$`));
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
  for (const path of ['settings/ai', 'settings/search', 'automation/plans', 'automation/runs']) {
    const response = await page.request.get(`/x-pulse/api/backend/v1/${path}`);
    expect(response.status()).toBe(200);
  }
  const buffer = await requireFromCore('sharp')({ create: { width: 2, height: 2, channels: 3, background: '#5246dc' } }).png().toBuffer();
  await page.getByLabel('选择帖子图片').setInputFiles({ name: 'subpath.png', mimeType: 'image/png', buffer });
  await expect(page.locator('.media-attachment')).toHaveCount(1);
  await expect(page.locator('.media-attachment > img')).toHaveAttribute('src', /^\/x-pulse\/api\/backend\/v1\/media\//);
  await expect.poll(() => page.locator('.media-attachment > img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  await page.getByRole('textbox', { name: '帖子正文' }).fill('子路径发布回归');
  await page.getByRole('button', { name: '立即发布', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '请求已完成（未发送到 X）' })).toBeVisible();
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page).toHaveURL(/\/x-pulse\/login$/);
  expect((await context.cookies()).find(cookie => cookie.name === 'xpulse_session')).toBeUndefined();
  await page.goto('/x-pulse/compose'); await expect(page).toHaveURL(/\/x-pulse\/login$/);
  expect((await page.request.get('/api/backend/v1/auth/session')).status()).toBe(404);
  expect(escapedAssets).toEqual([]);
});

test('routes candidate generation and confirmation through the application prefix with session protection', async ({ page }) => {
  await page.goto('/x-pulse/login');
  await page.getByRole('textbox', { name: '管理员账号', exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('xpulse-demo');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page).toHaveURL(/\/x-pulse\/hot$/);
  const origin = 'http://127.0.0.1:3111';
  const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const created = await page.request.post('/x-pulse/api/backend/v1/automation/plans', { headers: { Origin: origin }, data: {
    name: 'Subpath review', keywords: ['开发工具'], prompt: '写一个具体观察', enabled: false, dailyCount: 1, timezone: 'UTC', startDate: day, endDate: day,
    scheduleMode: 'fixed', fixedTimes: ['12:00'], windowStart: '09:00', windowEnd: '22:00', intervalMinutes: 180, minIntervalMinutes: 60,
    language: 'zh-CN', maxWeightedLength: 280, allowLinks: false, hashtags: [], forbiddenWords: [], excludedKeywords: [], forbiddenTopics: [], runMode: 'review', recency: 'day', useXHotPosts: true,
  } });
  expect(created.status()).toBe(201);
  const { plan } = await created.json();
  const path = `/x-pulse/api/backend/v1/automation/plans/${plan.id}/generate-day`;
  expect((await page.request.post(path, { headers: { Origin: 'https://cross-site.example' }, data: { day } })).status()).toBe(403);
  const generated = await page.request.post(path, { headers: { Origin: origin }, data: { day } });
  expect(generated.status()).toBe(200);
  const { runs } = await generated.json();
  // No AI key exists in this isolated server: the route must retain a failed
  // candidate and must never bypass configuration or publish it.
  expect(runs).toHaveLength(1); expect(runs[0].status).toBe('failed');
  const confirmation = await page.request.post(`/x-pulse/api/backend/v1/automation/runs/${runs[0].id}/approve`, { headers: { Origin: origin }, data: {} });
  expect(confirmation.status()).toBe(409);
  expect((await confirmation.json()).error.code).toBe('AUTOMATION_RUN_LOCKED');
  const schedules = await page.request.get('/x-pulse/api/backend/v1/posts/scheduled');
  expect((await schedules.json()).scheduled).toHaveLength(0);
  await page.goto('/x-pulse/compose?tab=scheduled');
  await expect(page.getByRole('button', { name: '待发送', exact: true })).toHaveClass(/active/);
});
