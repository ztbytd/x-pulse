import { expect, test, type Page } from '@playwright/test';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWOITnjwH4QZYAwAWOIKaedAoIcAAAAASUVORK5CYII=', 'base64');
const origin = 'http://127.0.0.1:3100';
async function login(page: Page) {
  page.on('dialog', dialog => dialog.accept());
  await page.goto('/login');
  await page.getByRole('textbox', { name: '管理员账号', exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('xpulse-demo');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page).toHaveURL(/\/hot$/);
  await page.goto('/compose');
  await expect(page.getByRole('textbox', { name: '帖子正文' })).toBeVisible();
}

test('uploads four validated images, saves ALT and draft references, and publishes images alone', async ({ page }) => {
  await login(page);
  await page.getByLabel('选择帖子图片').setInputFiles(Array.from({ length: 4 }, (_, i) => ({ name: `fixture-${i}.png`, mimeType: 'image/png', buffer: png })));
  await expect(page.locator('.media-attachment')).toHaveCount(4);
  await expect(page.getByLabel('选择帖子图片')).toBeDisabled();
  const altSaved = page.waitForResponse(response => response.url().includes('/api/backend/v1/media/') && response.request().method() === 'PUT');
  await page.getByLabel('图片1替代文本').fill('测试图片的替代文本');
  await page.getByLabel('图片1替代文本').press('Tab');
  expect((await altSaved).status()).toBe(200);
  await page.getByRole('textbox', { name: '帖子正文' }).fill('带图片的草稿回归');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '草稿已保存' })).toBeVisible();
  const draft = (await (await page.request.get('/api/backend/v1/drafts')).json()).drafts.find((row: { content: string }) => row.content === '带图片的草稿回归');
  expect(draft.mediaIds).toHaveLength(4);
  expect((await page.request.delete(`/api/backend/v1/media/${draft.mediaIds[0]}`, { headers: { Origin: origin } })).status()).toBe(409);
  await page.reload();
  await expect(page.locator('.media-attachment')).toHaveCount(4);
  await expect(page.getByLabel('图片1替代文本')).toHaveValue('测试图片的替代文本');
  await page.getByRole('textbox', { name: '帖子正文' }).fill('');
  await page.getByRole('button', { name: '立即发布', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '请求已完成（未发送到 X）' })).toBeVisible();
  const tasks = (await (await page.request.get('/api/backend/v1/posts/tasks')).json()).tasks;
  expect(tasks.some((task: { content: string; mediaIds?: string[]; status: string }) => task.content === '' && task.mediaIds?.length === 4 && task.status === 'published')).toBe(true);
});

test('rejects corrupted and over-limit image files before publication', async ({ page }) => {
  await login(page);
  await page.getByLabel('选择帖子图片').setInputFiles({ name: 'forged.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAAAAAAAAAAAUlEQVQAAAAAAAAAAABJRU5EAAAAAA==', 'base64') });
  await expect(page.locator('.media-errors')).toBeVisible();
  await expect(page.locator('.media-attachment')).toHaveCount(0);
  await page.getByLabel('选择帖子图片').setInputFiles({ name: 'too-large.png', mimeType: 'image/png', buffer: Buffer.alloc(5 * 1024 * 1024 + 1) });
  await expect(page.locator('.media-errors')).toContainText('5 MB');
  await expect(page.getByRole('button', { name: '立即发布', exact: true })).toBeDisabled();
});

test('creates and cancels a scheduled post, then executes a due post exactly once', async ({ page }) => {
  await login(page);
  await page.getByRole('textbox', { name: '帖子正文' }).fill('通过界面创建的排期');
  await page.getByRole('radio', { name: '定时发布', exact: true }).check();
  await expect(page.locator('input[type="datetime-local"]')).toBeVisible();
  await page.getByRole('button', { name: '保存排期', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '排期已保存' })).toBeVisible();
  await page.getByRole('button', { name: '取消排期', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '排期已取消' })).toBeVisible();
  const created = await page.request.post('/api/backend/v1/posts/schedule', {
    headers: { Origin: origin },
    data: { content: '真实定时器回归', idempotencyKey: `e2e-schedule-${Date.now()}`, scheduledAt: new Date(Date.now() + 1200).toISOString(), allowUrl: false, splitUrlToReply: false },
  });
  expect(created.status()).toBe(201);
  const id = (await created.json()).scheduled.id;
  await expect.poll(async () => {
    const rows = (await (await page.request.get('/api/backend/v1/posts/scheduled')).json()).scheduled;
    return rows.find((row: { id: string }) => row.id === id)?.status;
  }, { timeout: 15_000 }).toBe('completed');
  const tasks = (await (await page.request.get('/api/backend/v1/posts/tasks')).json()).tasks;
  expect(tasks.filter((task: { idempotencyKey: string }) => task.idempotencyKey === `scheduled-${id}`)).toHaveLength(1);
});
