import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByRole('button', { name: '进入演示工作台' }).click();
  await expect(page).toHaveURL(/\/hot$/);
  await expect(page.getByRole('heading', { name: '热门榜单', exact: true })).toBeVisible();
}

test('saves a key through the encrypted settings form, masks it, checks Mock state, and explicitly clears it', async ({ page }) => {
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
  await expect(section.getByText('••••X9q2', { exact: true })).toBeVisible();
  await expect(section.getByRole('status').filter({ hasText: '新凭据已加密保存' })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))))).not.toContain(key);

  const overview = await page.request.get('/api/backend/v1/settings/credentials');
  expect(overview.status()).toBe(200);
  expect(await overview.text()).not.toContain(key);
  const status = (await overview.json()).providers.twitterapi_io;
  expect(status.fields.apiKey).toEqual({ configured: true, suffix: 'X9q2' });
  const before = await (await page.request.get('/api/backend/v1/billing/summary')).json();
  const checkResponse = page.waitForResponse(response => response.url().endsWith('/api/backend/v1/settings/test-connection') && response.request().method() === 'POST');
  await section.getByRole('button', { name: '检查演示状态', exact: true }).click();
  const checked = await checkResponse;
  expect(checked.status()).toBe(200);
  expect(await checked.json()).toMatchObject({ provider: 'twitterapi_io', mode: 'mock', connected: false, verified: false, estimatedCostUsd: 0 });
  await expect(section.getByRole('status').filter({ hasText: '未向真实服务发起验证' })).toBeVisible();
  const after = await (await page.request.get('/api/backend/v1/billing/summary')).json();
  expect(after.spentMicros).toBe(before.spentMicros);
  expect(after.requests).toBe(before.requests);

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
