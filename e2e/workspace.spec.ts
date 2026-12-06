import { expect, test, type Page } from '@playwright/test';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByRole('textbox', { name: '管理员账号', exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('xpulse-demo');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page).toHaveURL(/\/hot$/);
  await expect(page.getByRole('heading', { name: '热门榜单', exact: true })).toBeVisible();
}
test.beforeEach(async ({ page }) => { page.on('dialog', dialog => dialog.accept()); });

test('requires a session, filters the feed, saves a bookmark, and revokes logout', async ({ page }) => {
  await page.goto('/hot');
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get('/api/backend/v1/hot/posts')).status()).toBe(401);
  await login(page);
  await expect(page.locator('.post-card')).toHaveCount(20);
  await page.getByRole('button', { name: 'Top 10', exact: true }).click();
  await expect(page.locator('.post-card')).toHaveCount(10);
  await page.getByRole('button', { name: '收藏帖子', exact: true }).first().click();
  await expect(page.getByRole('status').filter({ hasText: '已加入收藏' })).toBeVisible();
  await page.getByRole('button', { name: /我的收藏/ }).click();
  await expect(page.locator('.post-card')).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole('heading', { name: '热门榜单', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get('/api/backend/v1/bookmarks')).status()).toBe(401);
});

test('queries a keyword and maintains its saved topic', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: '关键词雷达', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索关键词' }).fill('AI Agent');
  await page.getByRole('button', { name: '保存专题', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '已保存专题' })).toBeVisible();
  await page.getByRole('button', { name: '查找热帖', exact: true }).click();
  await expect(page).toHaveURL(/q=AI%20Agent/);
  await expect(page.locator('.post-card').first()).toContainText('AI Agent');
  await page.getByRole('button', { name: '删除专题 AI Agent', exact: true }).click();
  await expect(page.getByRole('button', { name: '删除专题 AI Agent', exact: true })).toHaveCount(0);
});

test('persists a draft, validates URL strategy, and publishes only once', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: '发帖工作台', exact: true }).click();
  const content = `草稿回归测试 ${Date.now()} https://example.com`;
  await page.getByRole('textbox', { name: '帖子正文' }).fill(content);
  await expect(page.getByRole('button', { name: '立即发布', exact: true })).toBeDisabled();
  await page.getByRole('radio', { name: '链接放入首条回复' }).check();
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '草稿已保存' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('textbox', { name: '帖子正文' })).toHaveValue(content);
  await page.getByRole('button', { name: '立即发布', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '请求已完成（未发送到 X）' })).toBeVisible();
  await page.getByRole('button', { name: '发布记录', exact: true }).click();
  const record = page.locator('.queue-item').filter({ hasText: content.replace(' https://example.com', '') });
  await expect(record).toContainText('未发送到 X');
  const preview = page.getByTestId('post-preview');
  await expect(preview.getByRole('heading', { name: '记录预览', exact: true })).toBeVisible();
  await expect(preview).toContainText('草稿回归测试');
  await record.getByRole('button', { name: '查看预览', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '帖子正文' })).toHaveValue(content);
  await preview.getByRole('button', { name: '返回实时预览', exact: true }).click();
  await expect(preview.getByRole('heading', { name: '实时预览', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '帖子正文' })).toHaveValue(content);
  await page.reload();
  await expect(page.getByRole('button', { name: '已提交 · 查看记录', exact: true })).toBeDisabled();
});

test('previews the latest published record without overwriting or resending the editor content', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const historicalContent = `已发布内容的预览回归\n${Array.from({ length: 18 }, (_, index) => `历史正文第 ${index + 1} 行`).join('\n')}`;
  const editorContent = '正在编辑的新帖子，不应被发布记录替换';
  const task = {
    id: 'fixture-live-preview-task', mode: 'live', content: historicalContent, replyContent: '已发布帖子的首条回复',
    mediaIds: [], status: 'published', publishedTweetId: '1234567890123456789', replyTweetId: null,
    estimatedCostMicros: 15000, errorMessage: null,
    createdAt: '2026-12-07T01:00:00.000Z', updatedAt: '2026-12-07T01:00:00.000Z',
  };
  let publishRequests = 0;
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/backend/v1/posts/publish')) publishRequests++; });
  await page.route('**/api/backend/v1/posts/tasks', route => route.fulfill({ json: { mode: 'live', tasks: [task] } }));
  await login(page);
  await page.goto('/compose');
  const editor = page.getByRole('textbox', { name: '帖子正文', exact: true });
  const preview = page.getByTestId('post-preview');
  await expect(editor).toHaveValue('');
  await expect(preview.getByRole('heading', { name: '记录预览', exact: true })).toBeVisible();
  await expect(preview).toContainText(historicalContent);
  await expect(preview).toContainText(task.replyContent);
  await expect(preview.getByRole('link', { name: '查看原帖', exact: true })).toHaveAttribute('href', `https://x.com/i/status/${task.publishedTweetId}`);

  await editor.fill(editorContent);
  await expect(preview.getByRole('heading', { name: '实时预览', exact: true })).toBeVisible();
  await expect(preview).toContainText(editorContent);
  await expect(preview).not.toContainText(historicalContent);
  const record = page.locator('.queue-item').filter({ hasText: historicalContent });
  await record.getByRole('button', { name: '查看预览', exact: true }).click();
  const previewHeading = preview.getByRole('heading', { name: '记录预览', exact: true });
  await expect(previewHeading).toBeInViewport({ ratio: 1 });
  await expect(preview).toBeFocused();
  await expect(preview).toContainText(historicalContent);
  await expect(editor).toHaveValue(editorContent);
  // Reopening the same record must bring its preview back after the click
  // scrolls down to the history button, even though the selected ID is unchanged.
  await record.getByRole('button', { name: '查看预览', exact: true }).click();
  await expect(previewHeading).toBeInViewport({ ratio: 1 });
  await expect(preview).toBeFocused();
  await expect(editor).toHaveValue(editorContent);
  await preview.getByRole('button', { name: '返回实时预览', exact: true }).click();
  await expect(preview.getByRole('heading', { name: '实时预览', exact: true })).toBeVisible();
  await expect(preview).toContainText(editorContent);
  await expect(editor).toHaveValue(editorContent);
  expect(publishRequests).toBe(0);
});

test('brings a history preview into view from a scrolled desktop record list', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  const records = Array.from({ length: 18 }, (_, index) => ({
    id: `fixture-desktop-preview-${index}`, mode: 'live', content: `历史记录 ${index + 1} 的完整内容`, replyContent: null,
    mediaIds: [], status: 'published', publishedTweetId: String(1234567890123456700n + BigInt(index)), replyTweetId: null,
    estimatedCostMicros: 15000, errorMessage: null,
    createdAt: new Date(Date.UTC(2026, 11, 7, 1, 59 - index)).toISOString(), updatedAt: '2026-12-07T02:00:00.000Z',
  }));
  let publishRequests = 0;
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/backend/v1/posts/publish')) publishRequests++; });
  await page.route('**/api/backend/v1/posts/tasks', route => route.fulfill({ json: { mode: 'live', tasks: records } }));
  await login(page);
  await page.goto('/compose');
  const preview = page.getByTestId('post-preview');
  const editor = page.getByRole('textbox', { name: '帖子正文', exact: true });
  const lastRecord = page.locator('.queue-item').filter({ hasText: records[17]!.content });
  await lastRecord.getByRole('button', { name: '查看预览', exact: true }).click();
  await expect.poll(() => page.locator('.queue-items').evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(preview.getByRole('heading', { name: '记录预览', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(preview).toBeFocused();
  await expect(preview).toContainText(records[17]!.content);
  await expect(editor).toHaveValue('');
  expect(publishRequests).toBe(0);
});

test('reuses a durable idempotency key after the successful response is lost', async ({ page }) => {
  await login(page);
  await page.goto('/compose');
  const before = (await (await page.request.get('/api/backend/v1/posts/tasks')).json()).tasks.length;
  const text = `丢失响应回归 ${Date.now()}`;
  await page.getByRole('textbox', { name: '帖子正文' }).fill(text);
  await page.route('**/api/backend/v1/posts/publish', async route => {
    await route.fetch();
    await route.abort('failed');
  }, { times: 1 });
  await page.getByRole('button', { name: '立即发布', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '保留了本次请求标识' })).toBeVisible();
  expect((await (await page.request.get('/api/backend/v1/posts/tasks')).json()).tasks.length).toBe(before + 1);
  await page.reload();
  await expect(page.getByRole('textbox', { name: '帖子正文' })).toHaveValue(text);
  await page.getByRole('button', { name: '立即发布', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '请求已完成（未发送到 X）' })).toBeVisible();
  expect((await (await page.request.get('/api/backend/v1/posts/tasks')).json()).tasks.length).toBe(before + 1);
});

test('supports a narrow viewport and all navigation destinations', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.getByRole('button', { name: '打开导航', exact: true }).click();
  await page.getByRole('link', { name: '费用与配额', exact: true }).click();
  await expect(page.getByRole('heading', { name: '费用与配额', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '打开导航', exact: true }).click();
  await page.getByRole('link', { name: '系统设置', exact: true }).click();
  await expect(page.getByRole('heading', { name: '系统设置', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('updates the active budget and cache preferences through their forms', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: '费用与配额', exact: true }).click();
  await page.getByRole('textbox', { name: '月度预算上限', exact: true }).fill('12.345678');
  await page.getByRole('button', { name: '保存预算', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '预算上限已更新' })).toBeVisible();
  expect((await (await page.request.get('/api/backend/v1/billing/summary')).json()).budgetMicros).toBe(12_345_678);
  await page.getByRole('link', { name: '系统设置', exact: true }).click();
  await page.getByLabel('榜单缓存时间').selectOption('1800');
  await page.getByRole('button', { name: '保存偏好', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '缓存与默认地区已更新' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('榜单缓存时间')).toHaveValue('1800');
  expect((await (await page.request.get('/api/backend/v1/preferences')).json()).monthlyBudgetUsd).toBe(12.345678);
});
