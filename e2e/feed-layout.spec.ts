import { expect, test } from '@playwright/test';

const imageOrigin = 'https://feed-images.example.test';
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/hN8AAAAASUVORK5CYII=', 'base64');
const base = { lang: 'en', likes: 1200, retweets: 200, replies: 30, views: 50000, createdAt: '2026-12-07T00:00:00Z', isReply: false, isRetweet: false };
const posts = [
  { ...base, id: 'layout-alpha', authorName: 'Alpha', authorHandle: 'alpha', authorAvatarUrl: imageOrigin + '/avatar.png', text: 'First line\nSecond line\nThird line\nFourth line\nFifth line\nSixth line', mediaUrls: [1, 2, 3, 4].map(index => `${imageOrigin}/media-${index}.png`), url: 'https://x.com/alpha/status/1' },
  { ...base, id: 'layout-beta', authorName: 'Beta', authorHandle: 'beta', authorAvatarUrl: imageOrigin + '/broken.png', text: 'A short post with a single image.', mediaUrls: [imageOrigin + '/media-1.png'], url: 'https://x.com/beta/status/2' },
  { ...base, id: 'layout-emoji', authorName: '😀 Author', authorHandle: 'emoji', text: 'A post without an avatar.', mediaUrls: [], url: 'https://x.com/emoji/status/3' },
];

test.beforeEach(async ({ page }) => {
  await page.route('**/api/backend/v1/hot/posts*', route => route.fulfill({ json: { posts, meta: { mode: 'mock', fromCache: true, stale: false, cachedAt: new Date().toISOString(), estimatedCostUsd: 0 } } }));
  await page.route(imageOrigin + '/**', route => route.request().url().endsWith('/broken.png') ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: 'image/png', body: pixel }));
  await page.goto('/login');
  await page.getByRole('textbox', { name: '管理员账号', exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('xpulse-demo');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page).toHaveURL(/\/hot$/);
  await expect(page.locator('.post-card')).toHaveCount(3);
});

test('defaults to compact rows, loads avatars safely, and preserves full text and all image links', async ({ page }) => {
  const cards = page.locator('.post-card');
  const first = cards.first();
  await expect(page.getByRole('button', { name: '列表视图', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.posts-grid')).toHaveClass(/list-view/);
  await first.scrollIntoViewIfNeeded();
  await expect.poll(() => first.locator('.author-avatar img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  const geometry = await first.evaluate(element => {
    const media = element.querySelector('.post-media')!.getBoundingClientRect();
    return { height: element.getBoundingClientRect().height, mediaWidth: media.width, mediaHeight: media.height };
  });
  expect(geometry.height).toBeLessThan(200);
  expect(geometry.mediaWidth).toBeLessThanOrEqual(120);
  expect(geometry.mediaHeight).toBeLessThanOrEqual(90);
  for (let index = 1; index <= 4; index++) {
    const imageLink = first.getByRole('link', { name: `打开第${index}张图片`, exact: true });
    await expect(imageLink).toBeVisible();
    await expect(imageLink).toHaveAttribute('href', `${imageOrigin}/media-${index}.png`);
    await expect(imageLink).toHaveAttribute('target', '_blank');
  }
  await first.getByRole('button', { name: '展开全文', exact: true }).click();
  await expect(first.locator('.post-text')).toHaveClass(/expanded/);
  await expect(first.locator('.post-text')).toContainText('Sixth line');
  await first.getByRole('button', { name: '收起', exact: true }).click();
  await expect(first.locator('.post-text')).not.toHaveClass(/expanded/);
  await cards.nth(1).scrollIntoViewIfNeeded();
  await expect(cards.nth(1).locator('.author-avatar')).toHaveText('B');
  await expect(cards.nth(1).locator('.author-avatar img')).toHaveCount(0);
  await expect(cards.nth(2).locator('.author-avatar')).toHaveText('😀');
});

test('remembers the view choice and keeps thumbnails and actions inside a phone viewport', async ({ page }) => {
  const grid = page.getByRole('button', { name: '网格视图', exact: true });
  const list = page.getByRole('button', { name: '列表视图', exact: true });
  await grid.click();
  await page.reload();
  await expect(grid).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.posts-grid')).not.toHaveClass(/list-view/);
  await list.click();
  await page.reload();
  await expect(list).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 390, height: 844 });
  const first = page.locator('.post-card').first();
  await first.scrollIntoViewIfNeeded();
  const size = await first.locator('.post-media').boundingBox();
  expect(size!.width).toBeLessThanOrEqual(90);
  expect(size!.height).toBeLessThanOrEqual(90);
  const trendSize = await page.locator('.trend-chips').boundingBox();
  expect(trendSize!.height).toBeLessThan(50);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await expect(first.getByRole('button', { name: '收藏帖子', exact: true })).toBeVisible();
  await expect(first.getByRole('button', { name: '灵感创作', exact: true })).toBeVisible();
});
