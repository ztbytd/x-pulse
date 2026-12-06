import { expect, test } from '@playwright/test';

test('configures OAuth2 without exposing credentials, confirms clearing, and validates the authorization destination', async ({ page }) => {
  const initial = {
    available: true, clientConfigured: false, authorized: false, reauthorizationRequired: false,
    redirectUri: 'http://127.0.0.1:3100/oauth/x/callback', expiresAt: null,
    scopes: ['tweet.read', 'tweet.write', 'users.read', 'offline.access', 'media.write'],
  };
  let status = { ...initial };
  let saves = 0;
  let clears = 0;
  let authorizationUrl = 'https://evil.example/i/oauth2/authorize';
  const clientId = 'fake-e2e-client-identifier';
  const clientSecret = 'fake-e2e-client-secret-X9q2';
  await page.route('**/api/backend/v1/settings/oauth/x', async route => {
    const request = route.request();
    if (request.method() === 'PUT') {
      expect(request.postDataJSON()).toEqual({ clientId, clientSecret });
      saves++; status = { ...status, clientConfigured: true };
    } else if (request.method() === 'DELETE') {
      expect(request.postDataJSON()).toEqual({ confirm: true });
      clears++; status = { ...initial };
    }
    await route.fulfill({ json: status });
  });
  await page.route('**/api/backend/v1/settings/oauth/x/start', route => route.fulfill({ json: { authorizationUrl } }));
  await page.goto('/login');
  await page.getByRole('textbox', { name: '管理员账号', exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('xpulse-demo');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page).toHaveURL(/\/hot$/);
  await page.goto('/settings');
  const section = page.locator('section[aria-labelledby="x-oauth-title"]');
  const idInput = page.getByLabel('X OAuth 2.0 Client ID', { exact: true });
  const secretInput = page.getByLabel('X OAuth 2.0 Client Secret', { exact: true });
  await expect(section).toBeVisible();
  await expect(section.getByLabel('Callback URI / redirect URL', { exact: true })).toHaveValue(initial.redirectUri);
  await expect(section.getByLabel('Website URL', { exact: true })).toHaveValue('http://127.0.0.1:3100/');
  await expect(section.getByRole('button', { name: '连接 X 账号', exact: true })).toBeDisabled();
  await expect(idInput).toHaveAttribute('type', 'password');
  await expect(secretInput).toHaveAttribute('type', 'password');
  await idInput.fill(clientId); await secretInput.fill(clientSecret);
  await section.getByRole('button', { name: '加密保存应用凭据', exact: true }).click();
  await expect(section.getByRole('status')).toContainText('应用凭据已加密保存');
  expect(saves).toBe(1);
  await expect(idInput).toHaveValue(''); await expect(secretInput).toHaveValue('');
  await expect(idInput).toHaveAttribute('placeholder', '••••••••（已保存）');
  await expect(secretInput).toHaveAttribute('placeholder', '••••••••（已保存）');
  await expect(section.getByRole('button', { name: '加密保存应用凭据', exact: true })).toBeDisabled();
  await idInput.fill('incomplete-new-client-id');
  await expect(section.getByRole('button', { name: '加密保存应用凭据', exact: true })).toBeDisabled();
  await secretInput.fill('••••••••');
  await expect(section.getByRole('button', { name: '加密保存应用凭据', exact: true })).toBeDisabled();
  await secretInput.fill('');
  await idInput.fill('');
  expect(saves).toBe(1);
  await expect(section.getByText('应用凭据已保存 · 等待账号授权', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))))).not.toContain(clientSecret);
  expect(await section.textContent()).not.toContain(clientSecret);
  await section.getByRole('button', { name: '连接 X 账号', exact: true }).click();
  await expect(section.getByRole('status')).toContainText('授权地址无效');
  await expect(page).toHaveURL(/\/settings$/);
  await section.getByRole('button', { name: '清除应用与授权', exact: true }).click();
  expect(clears).toBe(0);
  await section.getByRole('button', { name: '取消', exact: true }).click();
  expect(clears).toBe(0);
  await section.getByRole('button', { name: '清除应用与授权', exact: true }).click();
  await section.getByRole('button', { name: '确认清除授权', exact: true }).click();
  await expect(section.getByRole('status')).toContainText('已清除');
  expect(clears).toBe(1);
  await expect(idInput).toHaveAttribute('placeholder', '输入 Client ID');
  await expect(secretInput).toHaveAttribute('placeholder', '输入 Client Secret');
  await expect(section.getByRole('button', { name: '连接 X 账号', exact: true })).toBeDisabled();
  await idInput.fill(clientId); await secretInput.fill(clientSecret);
  await section.getByRole('button', { name: '加密保存应用凭据', exact: true }).click();
  await expect(section.getByRole('status')).toContainText('应用凭据已加密保存');
  authorizationUrl = `https://x.com/i/oauth2/authorize?response_type=code&state=${'a'.repeat(43)}`;
  await page.route('https://x.com/i/oauth2/authorize?**', route => route.fulfill({ contentType: 'text/html', body: '<p>Mock X authorization page</p>' }));
  await section.getByRole('button', { name: '连接 X 账号', exact: true }).click();
  await expect(page).toHaveURL(authorizationUrl);
  await expect(page.getByText('Mock X authorization page')).toBeVisible();
});

test('OAuth callback removes authorization query values and shows a bounded failure message', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('textbox', { name: '管理员账号', exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('xpulse-demo');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page).toHaveURL(/\/hot$/);
  await page.goto('/oauth/x/callback?code=fake-private-authorization-code&error_description=private-text');
  const section = page.locator('section[aria-labelledby="x-oauth-title"]');
  await expect(section.getByRole('status').filter({ hasText: 'X 授权未完成' })).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);
  expect(await page.textContent('body')).not.toContain('fake-private-authorization-code');
  expect(await page.textContent('body')).not.toContain('private-text');
});
