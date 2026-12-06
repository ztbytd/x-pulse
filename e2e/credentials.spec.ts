import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByRole('textbox', { name: '管理员账号', exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('xpulse-demo');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page).toHaveURL(/\/hot$/);
  await expect(page.getByRole('heading', { name: '热门榜单', exact: true })).toBeVisible();
}

test('saves a key, shows a safe masked placeholder, prevents empty replacement, and explicitly clears it', async ({ page }) => {
  await login(page);
  await page.goto('/settings');
  const section = page.locator('section[aria-labelledby="credential-twitterapi_io-title"]');
  // Password inputs do not expose the textbox role consistently across engines.
  const keyInput = page.getByLabel('TwitterAPI.io 新 API Key', { exact: true });
  await expect(section).toBeVisible();
  await expect(keyInput).toBeEnabled();
  expect(await keyInput.getAttribute('type')).toBe('password');
  const key = `fake-e2e-key-${randomUUID()}-X9q2`;
  await keyInput.fill(key);

  const saveResponse = page.waitForResponse(response => response.url().endsWith('/api/backend/v1/settings/credentials/twitterapi_io') && response.request().method() === 'PUT');
  await section.getByRole('button', { name: '加密保存新凭据', exact: true }).click();
  const saved = await saveResponse;
  expect(saved.status()).toBe(200);
  const savedBody = await saved.json();
  expect(savedBody).toMatchObject({ masterKeyConfigured: true, status: { configured: true, source: 'encrypted', fields: { apiKey: { configured: true, suffix: 'X9q2' } } } });
  expect(JSON.stringify(savedBody)).not.toContain(key);
  expect(JSON.stringify(savedBody)).not.toContain('1111111111111111111111111111111111111111111111111111111111111111');
  expect(savedBody.status.fields.apiKey).not.toHaveProperty('value');
  expect(savedBody.status.fields.apiKey).not.toHaveProperty('ciphertext');
  await expect(keyInput).toHaveValue('');
  await expect(keyInput).toHaveAttribute('placeholder', '••••X9q2（已保存）');
  await expect(section.getByRole('button', { name: '加密保存新凭据', exact: true })).toBeDisabled();
  await keyInput.fill('••••X9q2');
  await expect(section.getByRole('button', { name: '加密保存新凭据', exact: true })).toBeDisabled();
  await keyInput.fill('');
  await expect(section.getByText('••••X9q2', { exact: true })).toBeVisible();
  await expect(section.getByRole('status').filter({ hasText: '新凭据已加密保存' })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))))).not.toContain(key);

  const overview = await page.request.get('/api/backend/v1/settings/credentials');
  expect(overview.status()).toBe(200);
  expect(await overview.text()).not.toContain(key);
  const status = (await overview.json()).providers.twitterapi_io;
  expect(status.fields.apiKey).toEqual({ configured: true, suffix: 'X9q2' });
  // The fixture uses an isolated Mock server. It must not claim a real connection.
  await expect(section.getByRole('button', { name: '验证连接', exact: true })).toBeDisabled();
  await page.reload();
  await expect(keyInput).toHaveValue('');
  await expect(keyInput).toHaveAttribute('placeholder', '••••X9q2（已保存）');
  await expect(section.getByRole('button', { name: '加密保存新凭据', exact: true })).toBeDisabled();

  await section.getByRole('button', { name: '清除并停用', exact: true }).click();
  // The first click opens confirmation and leaves the configured key active.
  expect((await (await page.request.get('/api/backend/v1/settings/credentials')).json()).providers.twitterapi_io.configured).toBe(true);
  await expect(section.getByRole('button', { name: '确认清除', exact: true })).toBeVisible();
  const clearResponse = page.waitForResponse(response => response.url().endsWith('/api/backend/v1/settings/credentials/twitterapi_io') && response.request().method() === 'DELETE');
  await section.getByRole('button', { name: '确认清除', exact: true }).click();
  const cleared = await clearResponse;
  expect(cleared.status()).toBe(200);
  expect((await cleared.json()).status).toMatchObject({ configured: false, source: 'disabled', fields: { apiKey: { configured: false, suffix: null } } });
  await expect(section.getByText('已停用', { exact: true })).toBeVisible();
  await expect(keyInput).toHaveValue('');
  await expect(keyInput).toHaveAttribute('placeholder', '输入完整新密钥');
  await expect(section.getByText('••••X9q2', { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(section.getByText('已停用', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))))).not.toContain(key);
});

test('rejects unauthenticated and cross-site fee-triggering GET requests without revoking the valid session', async ({ page }) => {
  expect((await page.request.get('/api/backend/v1/hot/posts')).status()).toBe(401);
  await login(page);
  for (const fetchSite of ['cross-site', 'same-site']) {
    const blocked = await page.request.get('/api/backend/v1/hot/posts?forceRefresh=true', {
      headers: { Origin: 'https://untrusted.example', 'Sec-Fetch-Site': fetchSite },
    });
    expect(blocked.status()).toBe(403);
  }
  const session = await page.request.get('/api/backend/v1/auth/session');
  expect(session.status()).toBe(200);
  expect(await session.json()).toMatchObject({ authenticated: true, user: { username: 'admin' }, mode: 'mock' });
  expect((await page.request.get('/api/backend/v1/hot/posts')).status()).toBe(200);
  await expect(page.getByRole('heading', { name: '热门榜单', exact: true })).toBeVisible();
});
