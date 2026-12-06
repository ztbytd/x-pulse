import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const requireFromCore = createRequire(new URL('../packages/core/package.json', import.meta.url));
const origin = 'http://127.0.0.1:3100';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByRole('textbox', { name: '管理员账号', exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('xpulse-demo');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page).toHaveURL(/\/hot$/);
  await expect(page.getByRole('heading', { name: '热门榜单', exact: true })).toBeVisible();
}
async function png(name: string, background: { r: number; g: number; b: number }) {
  const sharp = requireFromCore('sharp');
  const buffer: Buffer = await sharp({ create: { width: 3, height: 3, channels: 3, background } }).png().toBuffer();
  return { name, mimeType: 'image/png', buffer };
}
async function attachmentIds(page: Page): Promise<string[]> {
  const sources = await page.locator('.media-attachment > img').evaluateAll(images => images.map(image => image.getAttribute('src') ?? ''));
  return sources.map(source => {
    const match = /\/media\/([0-9a-f-]{36})\/content$/.exec(new URL(source, origin).pathname);
    expect(match, `Expected a media preview URL, received ${source}`).toBeTruthy();
    return match![1]!;
  });
}

test.beforeEach(async ({ page }) => { page.on('dialog', dialog => dialog.accept()); });

test('persists topic edits, pause/resume state and polling intervals after browser reloads', async ({ page }) => {
  await login(page);
  await page.goto('/search');
  const initialName = `专题边界 ${randomUUID().slice(0, 8)}`;
  const editedName = `${initialName} 已编辑`;
  let id: string | undefined;
  try {
    await page.getByRole('textbox', { name: '搜索关键词', exact: true }).fill(initialName);
    await page.getByRole('button', { name: '保存专题', exact: true }).click();
    await expect(page.getByRole('button', { name: `编辑专题 ${initialName}`, exact: true })).toBeVisible();
    const initial = (await (await page.request.get('/api/backend/v1/keywords')).json()).keywords.find((row: { keyword: string }) => row.keyword === initialName);
    expect(initial).toBeTruthy(); id = initial.id;

    await page.getByRole('button', { name: `编辑专题 ${initialName}`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '编辑监控专题', exact: true });
    await dialog.getByLabel('专题关键词', { exact: true }).fill(editedName);
    await dialog.getByLabel('最低点赞', { exact: true }).fill('2000');
    await dialog.getByLabel('语言').selectOption('zh');
    await dialog.getByLabel('基础巡检周期').selectOption('30');
    await dialog.getByRole('checkbox', { name: '启用此专题巡检', exact: true }).uncheck();
    await dialog.getByRole('button', { name: '保存专题设置', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.topic-card').filter({ hasText: editedName })).toContainText('已暂停 · 每 30 分钟');

    await page.reload();
    await page.getByRole('button', { name: `编辑专题 ${editedName}`, exact: true }).click();
    await expect(dialog.getByLabel('专题关键词', { exact: true })).toHaveValue(editedName);
    await expect(dialog.getByLabel('最低点赞', { exact: true })).toHaveValue('2000');
    await expect(dialog.getByLabel('语言')).toHaveValue('zh');
    await expect(dialog.getByLabel('基础巡检周期')).toHaveValue('30');
    await expect(dialog.getByRole('checkbox', { name: '启用此专题巡检', exact: true })).not.toBeChecked();
    await dialog.getByRole('checkbox', { name: '启用此专题巡检', exact: true }).check();
    await dialog.getByLabel('基础巡检周期').selectOption('60');
    await dialog.getByRole('button', { name: '保存专题设置', exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await expect(page.locator('.topic-card').filter({ hasText: editedName })).toContainText('已启用 · 每 60 分钟');
    const persisted = (await (await page.request.get('/api/backend/v1/keywords')).json()).keywords.find((row: { id: string }) => row.id === id);
    expect(persisted).toMatchObject({ keyword: editedName, minLikes: 2000, lang: 'zh', cronIntervalMin: 60, isActive: true });
  } finally {
    if (id) await page.request.delete(`/api/backend/v1/keywords/${id}`, { headers: { Origin: origin } });
  }
});

test('sends reordered image IDs in the same order shown by the editor and preview', async ({ page }) => {
  await login(page); await page.goto('/compose');
  const content = `图片排序回归 ${randomUUID().slice(0, 8)}`;
  await page.getByRole('textbox', { name: '帖子正文', exact: true }).fill(content);
  await page.getByLabel('选择帖子图片').setInputFiles([
    await png('first-red.png', { r: 210, g: 40, b: 40 }),
    await png('second-blue.png', { r: 40, g: 70, b: 210 }),
  ]);
  await expect(page.locator('.media-attachment')).toHaveCount(2);
  const initial = await attachmentIds(page);
  expect(initial[0]).not.toBe(initial[1]);
  await page.getByRole('button', { name: '图片2前移', exact: true }).click();
  const reversed = [initial[1]!, initial[0]!];
  await expect.poll(() => attachmentIds(page)).toEqual(reversed);
  const previews = await page.locator('.preview-media-grid > img').evaluateAll(images => images.map(image => image.getAttribute('src')));
  expect(previews).toEqual(reversed.map(id => `/api/backend/v1/media/${id}/content`));

  const request = page.waitForRequest(value => value.url().endsWith('/api/backend/v1/posts/publish') && value.method() === 'POST');
  await page.getByRole('button', { name: '立即发布', exact: true }).click();
  expect((await request).postDataJSON().mediaIds).toEqual(reversed);
  await expect(page.getByRole('status').filter({ hasText: '请求已完成（未发送到 X）' })).toBeVisible();
  const tasks = (await (await page.request.get('/api/backend/v1/posts/tasks')).json()).tasks.filter((row: { content: string }) => row.content === content);
  expect(tasks).toHaveLength(1);
  expect(tasks[0]).toMatchObject({ status: 'published', mediaIds: reversed });
});

test('blocks publication while ALT saving fails and allows an explicit successful retry', async ({ page }) => {
  await login(page); await page.goto('/compose');
  const content = `ALT失败重试回归 ${randomUUID().slice(0, 8)}`;
  const alt = '蓝色方块，替代文本保存失败后重试';
  await page.getByRole('textbox', { name: '帖子正文', exact: true }).fill(content);
  await page.getByLabel('选择帖子图片').setInputFiles(await png('alt-retry-blue.png', { r: 40, g: 80, b: 210 }));
  await expect(page.locator('.media-attachment')).toHaveCount(1);
  const [id] = await attachmentIds(page);
  const publish = page.getByRole('button', { name: '立即发布', exact: true });
  await expect(publish).toBeEnabled();
  let failed = false;
  let publishRequests = 0;
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/backend/v1/posts/publish')) publishRequests += 1; });
  await page.route(new RegExp(`/api/backend/v1/media/${id}$`), async route => {
    if (!failed && route.request().method() === 'PUT') {
      failed = true;
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'ALT_SAVE_FAILED', message: '替代文本暂未保存，请重试。' } }) });
    } else { await route.continue(); }
  });

  const field = page.getByLabel('图片1替代文本', { exact: true });
  await field.fill(alt);
  await expect(publish).toBeDisabled();
  await expect(page.locator('.media-errors')).toContainText('替代文本暂未保存，请重试。');
  expect(failed).toBe(true);
  await expect(publish).toBeDisabled();
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeDisabled();
  expect(publishRequests).toBe(0);
  expect((await (await page.request.get(`/api/backend/v1/media/${id}`)).json()).media.alt).toBe('');

  const retried = page.waitForResponse(response => response.url().endsWith(`/api/backend/v1/media/${id}`) && response.request().method() === 'PUT' && response.status() === 200);
  await page.getByRole('button', { name: '保存 ALT', exact: true }).click();
  await retried;
  await expect(page.locator('.media-errors')).toHaveCount(0);
  await expect(publish).toBeEnabled();
  const saved = (await (await page.request.get(`/api/backend/v1/media/${id}`)).json()).media;
  expect(saved.alt).toBe(alt); expect(saved.version).toBeGreaterThan(1);
  await publish.click();
  await expect(page.getByRole('status').filter({ hasText: '请求已完成（未发送到 X）' })).toBeVisible();
  expect(publishRequests).toBe(1);
});
