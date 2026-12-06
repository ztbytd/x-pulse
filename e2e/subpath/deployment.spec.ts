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
