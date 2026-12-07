import { expect, test, type Page } from '@playwright/test';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWOITnjwH4QZYAwAWOIKaedAoIcAAAAASUVORK5CYII=', 'base64');
const imageOrigin = 'https://i18n-content.example.test';
const post = {
  id: 'i18n-original-post', text: '热门榜单\n作者写的原文 Stay original 日本語。',
  authorName: '系统设置', authorHandle: 'original_author', lang: 'zh',
  likes: 12500, retweets: 250, replies: 38, views: 123456,
  createdAt: '2026-12-07T01:23:00.000Z', url: 'https://x.com/original_author/status/12345',
  mediaUrls: [imageOrigin + '/source.png'], isReply: false, isRetweet: false,
  media: [
    { type: 'photo', url: imageOrigin + '/source.png', altText: '作者提供的原始图片说明' },
    { type: 'video', url: imageOrigin + '/source.mp4', previewUrl: imageOrigin + '/source.png' },
  ],
};
const meta = { mode: 'mock', fromCache: true, stale: false, cachedAt: '2026-12-07T01:23:00.000Z', estimatedCostUsd: 0 };

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('管理员账号', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('xpulse-demo');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page).toHaveURL(/\/hot$/);
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/backend/v1/hot/posts*', route => route.fulfill({ json: { posts: [post], meta } }));
  await page.route('**/api/backend/v1/hot/trends*', route => route.fulfill({ json: { trends: [{ name: '用户话题 Keep original', query: 'Keep original' }], meta } }));
  await page.route('**/api/backend/v1/bookmarks', route => route.fulfill({ json: { bookmarks: [] } }));
  await page.route(imageOrigin + '/**', route => route.fulfill({ contentType: 'image/png', body: png }));
});

test('keeps editor text, image ALT, link strategy, schedule and request identity while switching English and Japanese', async ({ page }) => {
  let publishingWrites = 0;
  await page.route('**/api/backend/v1/posts/publish', route => { publishingWrites++; return route.abort(); });
  await page.route('**/api/backend/v1/posts/schedule', route => { publishingWrites++; return route.abort(); });
  await page.route('**/api/backend/v1/posts/tasks', route => route.fulfill({ json: { tasks: [] } }));
  await page.route('**/api/backend/v1/posts/scheduled', route => route.fulfill({ json: { scheduled: [] } }));
  await login(page);
  await page.goto('/compose');
  const original = '用户未保存的正文 Keep this 日本語 https://example.com/reference';
  const alt = '用户输入的图片说明 Keep ALT 日本語';
  const editor = page.locator('#post-content');
  await editor.fill(original);
  await page.getByRole('radio', { name: '链接放入首条回复', exact: true }).check();
  await page.getByRole('radio', { name: '定时发布', exact: true }).check();
  await page.locator('#scheduled-at').fill('2099-12-08T09:35');
  await page.getByLabel('选择帖子图片', { exact: true }).setInputFiles({ name: '原始文件名.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('.media-attachment')).toHaveCount(1);
  const savedAlt = page.waitForResponse(response => response.url().includes('/api/backend/v1/media/') && response.request().method() === 'PUT' && response.status() === 200);
  await page.getByLabel('图片1替代文本', { exact: true }).fill(alt);
  await page.getByLabel('图片1替代文本', { exact: true }).press('Tab');
  await savedAlt;
  await page.getByLabel('选择帖子图片', { exact: true }).setInputFiles({ name: '用户文件.txt', mimeType: 'text/plain', buffer: Buffer.from('unsupported') });
  await expect(page.locator('.media-errors')).toContainText('用户文件.txt：仅支持 JPG、PNG、WEBP。');
  const identity = JSON.stringify({ key: 'i18n-preserved-request', fingerprint: 'unchanged-fixture', status: 'failed' });
  await page.evaluate(value => localStorage.setItem('xpulse-publish-attempt:mock:admin', value), identity);
  const savedEditor = await page.evaluate(() => localStorage.getItem('xpulse-editor:mock:admin'));
  const mediaSource = await page.locator('.media-attachment img').getAttribute('src');

  await page.getByTestId('language-select').selectOption('en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Publishing');
  await expect(page.getByRole('button', { name: 'Save schedule', exact: true })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Put links in the first reply', exact: true })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Schedule post', exact: true })).toBeChecked();
  await expect(page.getByLabel('Alternative text for image 1', { exact: true })).toHaveValue(alt);
  await expect(page.getByRole('button', { name: 'Remove image 1', exact: true })).toBeVisible();
  await expect(page.locator('.media-errors')).toHaveText('用户文件.txt: only JPG, PNG and WEBP are supported.');
  await expect(editor).toHaveValue(original);
  await expect(page.locator('#scheduled-at')).toHaveValue('2099-12-08T09:35');

  await page.getByTestId('language-select').selectOption('ja');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('投稿管理');
  await expect(page.getByRole('button', { name: '予約を保存', exact: true })).toBeVisible();
  await expect(page.getByRole('radio', { name: '最初の返信にリンクを載せる', exact: true })).toBeChecked();
  await expect(page.getByRole('radio', { name: '予約投稿', exact: true })).toBeChecked();
  await expect(page.getByLabel('画像 1 の代替テキスト', { exact: true })).toHaveValue(alt);
  await expect(page.locator('.media-errors')).toHaveText('用户文件.txt：JPG、PNG、WEBP のみ対応しています。');
  await expect(editor).toHaveValue(original);
  await expect(page.locator('#scheduled-at')).toHaveValue('2099-12-08T09:35');
  await expect(page.locator('.media-attachment img')).toHaveAttribute('src', mediaSource!);
  expect(await page.evaluate(() => localStorage.getItem('xpulse-publish-attempt:mock:admin'))).toBe(identity);
  expect(await page.evaluate(() => localStorage.getItem('xpulse-editor:mock:admin'))).toBe(savedEditor);
  expect(publishingWrites).toBe(0);
});

test('preserves selected source previews and original authors, text and ALT on a 390px phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/backend/v1/posts/tasks', route => route.fulfill({ json: { tasks: [] } }));
  await page.route('**/api/backend/v1/posts/scheduled', route => route.fulfill({ json: { scheduled: [{
    id: 'i18n-source-schedule', mode: 'mock', content: '用户确认的排期正文 Keep this 日本語',
    allowUrl: false, splitUrlToReply: false, mediaIds: [], mediaVersions: [], sourcePosts: [post],
    scheduledAt: '2099-12-08T01:35:00.000Z', status: 'scheduled', attempts: 0, nextAttemptAt: null, error: null,
    createdAt: '2026-12-07T01:23:00.000Z', updatedAt: '2026-12-07T01:23:00.000Z',
  }] } }));
  await login(page);
  await page.goto('/compose?tab=scheduled');
  await page.locator('#post-content').fill('正在编辑的另一条原文');
  await page.getByTestId('language-select').selectOption('en');
  await page.getByRole('button', { name: 'Preview schedule i18n-source-schedule', exact: true }).click();
  const preview = page.getByTestId('post-preview');
  await expect(preview.getByRole('heading', { name: 'Scheduled preview', exact: true })).toBeVisible();
  const source = preview.getByRole('article', { name: 'Source post by @original_author', exact: true });
  await expect(source.locator('strong')).toHaveText(post.authorName);
  await expect(source.locator('p')).toHaveText(post.text);
  await expect(source.getByRole('img', { name: '作者提供的原始图片说明', exact: true })).toBeVisible();
  await expect(source.locator('video')).toHaveAttribute('aria-label', 'Original video 2');
  await expect(source.getByRole('link', { name: 'Original', exact: true })).toHaveAttribute('href', post.url);
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('link', { name: 'Auto posting', exact: true })).toBeVisible();
  await page.locator('.sidebar-backdrop').click({ position: { x: 380, y: 100 } });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await page.getByTestId('language-select').selectOption('ja');
  await expect(preview.getByRole('heading', { name: '予約プレビュー', exact: true })).toBeVisible();
  const japaneseSource = preview.getByRole('article', { name: '@original_author の元の投稿', exact: true });
  await expect(japaneseSource.locator('strong')).toHaveText(post.authorName);
  await expect(japaneseSource.locator('p')).toHaveText(post.text);
  await expect(japaneseSource.locator('video')).toHaveAttribute('aria-label', '元の動画 2');
  await expect(japaneseSource.getByRole('img', { name: '作者提供的原始图片说明', exact: true })).toBeVisible();
  await expect(page.locator('#post-content')).toHaveValue('正在编辑的另一条原文');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('keeps feed filters and original posts when interface language changes on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const filters = page.locator('.filter-field select');
  await filters.nth(0).selectOption('en');
  await filters.nth(1).selectOption('168');
  await filters.nth(2).selectOption('2000');
  await filters.nth(3).selectOption('views');
  await page.getByTestId('language-select').selectOption('en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Trending');
  const card = page.locator('.post-card');
  await expect(card.locator('.author-info strong')).toHaveText(post.authorName);
  await expect(card.locator('.post-text')).toHaveText(post.text);
  await expect(card.getByRole('button', { name: 'Bookmark post', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Inspiration', exact: true })).toBeVisible();
  await expect(card.getByRole('link', { name: 'Open image 1', exact: true })).toHaveAttribute('href', post.mediaUrls[0]);
  await expect(page.locator('.trend-chip')).toContainText('用户话题 Keep original');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await page.getByTestId('language-select').selectOption('ja');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('人気の投稿');
  await expect(filters.nth(0)).toHaveValue('en');
  await expect(filters.nth(1)).toHaveValue('168');
  await expect(filters.nth(2)).toHaveValue('2000');
  await expect(filters.nth(3)).toHaveValue('views');
  await expect(card.locator('.author-info strong')).toHaveText(post.authorName);
  await expect(card.locator('.post-text')).toHaveText(post.text);
  await expect(card.getByRole('button', { name: '投稿をブックマーク', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: '参考に作成', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});
