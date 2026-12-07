import { expect, test, type Page } from '@playwright/test';

test.use({ timezoneId: 'Asia/Tokyo' });

async function login(page: Page) {
  await page.goto('/login');
  await page.getByRole('textbox', { name: '管理员账号', exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('xpulse-demo');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page).toHaveURL(/\/hot$/);
}

test('switches settings languages without saving or clearing credentials and editable prompts', async ({ page }) => {
  let writes = 0;
  const originalPrompt = '保留用户写的中文提示词。Write naturally. 日本語の指示も保持する。';
  const preferences = { cacheTtlSeconds: 900, defaultWoeid: 1, monthlyBudgetUsd: 10, mode: 'mock', scope: 'single-process' };
  const provider = (baseUrl: string) => ({ baseUrl, estimatedCostMicros: 1000, configured: true, apiKeySuffix: 'S987' });
  await page.route('**/api/backend/v1/preferences', async route => {
    if (route.request().method() !== 'GET') writes++;
    await route.fulfill({ json: preferences });
  });
  await page.route('**/api/backend/v1/settings/credentials', route => route.fulfill({ json: {
    masterKeyConfigured: true,
    providers: {
      twitterapi_io: { provider: 'twitterapi_io', configured: true, stored: true, source: 'encrypted', fields: { apiKey: { configured: true, suffix: 'R123' } } },
      x_official: { provider: 'x_official', configured: false, stored: false, source: 'none', fields: {} },
    },
  } }));
  await page.route('**/api/backend/v1/settings/oauth/x', async route => {
    if (route.request().method() !== 'GET') writes++;
    await route.fulfill({ json: {
      available: true, clientConfigured: true, authorized: true, reauthorizationRequired: false,
      redirectUri: 'https://example.test/oauth/x/callback', scopes: ['tweet.write'], expiresAt: null,
    } });
  });
  await page.route('**/api/backend/v1/settings/ai**', async route => {
    if (route.request().method() !== 'GET') writes++;
    await route.fulfill({ json: { masterKeyConfigured: true, settings: {
      baseUrl: 'https://model.example.test/v1', model: 'user-selected-model', systemPrompt: originalPrompt,
      temperature: 0.7, maxOutputTokens: 1024, estimatedCostMicros: 20000, configured: true, apiKeySuffix: 'A456',
    } } });
  });
  await page.route('**/api/backend/v1/settings/search**', async route => {
    if (route.request().method() !== 'GET') writes++;
    await route.fulfill({ json: { masterKeyConfigured: true, settings: { provider: 'tavily', maxResults: 5, providers: {
      deepseek: provider('https://deepseek.example.test'), tavily: provider('https://search.example.test'),
      exa: provider('https://exa.example.test'), brave: provider('https://brave.example.test'),
    } } } });
  });
  await page.route('**/api/backend/v1/settings/credentials/*', async route => { writes++; await route.abort(); });
  await login(page);
  await page.goto('/settings');
  const credential = page.locator('section[aria-labelledby="credential-twitterapi_io-title"]');
  const ai = page.locator('section[aria-labelledby="ai-model-title"]');
  const search = page.locator('section[aria-labelledby="research-service-title"]');
  const readKey = credential.locator('input[type="password"]');
  const aiKey = ai.getByLabel('AI API Key', { exact: true });
  const clientId = page.getByLabel('X OAuth 2.0 Client ID', { exact: true });
  const clientSecret = page.getByLabel('X OAuth 2.0 Client Secret', { exact: true });
  await expect(readKey).toHaveAttribute('placeholder', '••••R123（已保存）');
  await expect(aiKey).toHaveAttribute('placeholder', '••••A456（已保存）');
  await expect(clientSecret).toHaveAttribute('placeholder', '••••••••（已保存）');
  await expect(ai.locator('textarea')).toHaveValue(originalPrompt);
  const editedPrompt = originalPrompt + '\n新增一条未保存的写作要求。';
  await ai.locator('textarea').fill(editedPrompt);
  await ai.getByLabel('模型名称', { exact: true }).fill('unsaved-user-model');
  await readKey.fill('unsaved-read-key');
  await aiKey.fill('unsaved-ai-key');
  await clientId.fill('unsaved-client-id');
  await clientSecret.fill('unsaved-client-secret');
  await search.getByLabel('测试关键词', { exact: true }).fill('用户输入的搜索词');
  await page.getByRole('combobox', { name: /^趋势默认地区/ }).selectOption('custom');
  const woeid = page.locator('input[inputmode="numeric"]');
  await woeid.fill('0');
  await page.getByRole('button', { name: '保存偏好', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '请输入有效的地区 WOEID。' })).toBeVisible();
  await page.getByTestId('language-select').selectOption('en');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Enter a valid region WOEID.' })).toBeVisible();
  await expect(readKey).toHaveAttribute('placeholder', '••••R123 (saved)');
  await expect(aiKey).toHaveAttribute('placeholder', '••••A456 (saved)');
  await expect(clientSecret).toHaveAttribute('placeholder', '•••••••• (saved)');
  await expect(ai.getByLabel('API type', { exact: true })).toHaveValue('OpenAI-compatible API');
  await expect(ai.getByLabel('Model name', { exact: true })).toHaveValue('unsaved-user-model');
  await page.getByTestId('language-select').selectOption('ja');
  await expect(page.getByRole('heading', { name: 'システム設定', exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: '有効な地域 WOEID を入力してください。' })).toBeVisible();
  await expect(ai.getByLabel('API の種類', { exact: true })).toHaveValue('OpenAI 互換 API');
  await expect(ai.locator('textarea')).toHaveValue(editedPrompt);
  await expect(readKey).toHaveValue('unsaved-read-key');
  await expect(aiKey).toHaveValue('unsaved-ai-key');
  await expect(clientId).toHaveValue('unsaved-client-id');
  await expect(clientSecret).toHaveValue('unsaved-client-secret');
  await expect(search.getByLabel('テスト用キーワード', { exact: true })).toHaveValue('用户输入的搜索词');
  await expect(woeid).toHaveValue('0');
  await expect(ai.getByLabel('モデル名', { exact: true })).toHaveValue('unsaved-user-model');
  expect(writes).toBe(0);
});

test('localizes billing dates, costs, chart details and existing validation while preserving inputs', async ({ page }) => {
  let writes = 0;
  await page.route('**/api/backend/v1/billing/summary?**', route => {
    const month = new URL(route.request().url()).searchParams.get('month')!;
    return route.fulfill({ json: {
      month, spentMicros: 1234500, reservedMicros: 250000, readMicros: 1000000, writeMicros: 234500,
      requests: 2, cacheHits: 1, budgetMicros: 10000000, remainingMicros: 8515500, usedPercent: 14.845,
      watermark: 'normal', estimatedCostUsd: 1.2345, reservedCostUsd: 0.25, readCostUsd: 1, writeCostUsd: 0.2345,
      cacheHitRate: 0.5, daily: [{ date: month + '-07', readMicros: 1000000, writeMicros: 234500, reservedMicros: 250000 }], mode: 'mock',
    } });
  });
  await page.route('**/api/backend/v1/billing/usage?**', route => {
    const month = new URL(route.request().url()).searchParams.get('month')!;
    return route.fulfill({ json: { records: [{ id: 'i18n-billing-row', month, kind: 'read', provider: 'ai_model',
      operationKey: 'i18n-settings', reservedMicros: 0, costMicros: 1234500, status: 'charged',
      itemsCount: 7, cacheHit: false, createdAt: month + '-07T13:24:00.000Z' }] } });
  });
  await page.route('**/api/backend/v1/preferences', async route => {
    if (route.request().method() !== 'GET') writes++;
    await route.fulfill({ json: { cacheTtlSeconds: 900, defaultWoeid: 1, monthlyBudgetUsd: 10, mode: 'mock', scope: 'single-process' } });
  });
  await login(page);
  await page.goto('/billing');
  const month = page.locator('input[type="month"]');
  await month.fill('2026-11');
  const budget = page.locator('.budget-form input');
  await budget.fill('1000000');
  await page.getByRole('button', { name: '保存预算', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '请输入 0 至 999999 的金额' })).toBeVisible();
  await page.getByTestId('language-select').selectOption('en');
  await expect(page.getByRole('heading', { name: 'Costs and quotas', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Estimated cost', exact: true })).toBeVisible();
  await expect(page.locator('tbody tr')).toContainText('AI model');
  await expect(page.locator('tbody td').first()).toHaveText(new Intl.DateTimeFormat('en', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Tokyo',
  }).format(new Date('2026-11-07T13:24:00.000Z')));
  await expect(page.locator('.table-money')).toHaveText(new Intl.NumberFormat('en', {
    style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6,
  }).format(1.2345));
  await expect(page.locator('.cost-chart svg')).toHaveAttribute('aria-label', 'Daily read and publishing cost stacked chart for Nov 2026');
  await expect(page.locator('.cost-chart svg title')).toHaveText('11/07: read $1.00, publish $0.2345');
  await expect(page.getByRole('status').filter({ hasText: 'Enter an amount from 0 to 999999 with up to 6 decimal places.' })).toBeVisible();
  await page.getByTestId('language-select').selectOption('ja');
  await expect(page.getByRole('heading', { name: '費用と割り当て', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: '推定費用', exact: true })).toBeVisible();
  await expect(page.locator('tbody td').first()).toHaveText(new Intl.DateTimeFormat('ja', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Tokyo',
  }).format(new Date('2026-11-07T13:24:00.000Z')));
  await expect(page.getByRole('status').filter({ hasText: '0〜999999 の金額を小数点以下 6 桁以内で入力してください。' })).toBeVisible();
  await expect(budget).toHaveValue('1000000');
  await expect(month).toHaveValue('2026-11');
  expect(writes).toBe(0);
});

test('retranslates connection-test messages and reformats their costs without testing again', async ({ page }) => {
  let requests = 0;
  let message = '读取服务连接已验证。';
  let cost = 0.00005;
  await page.route('**/api/backend/v1/settings', route => route.fulfill({ json: {
    mode: 'live', storageMode: 'memory', cacheTtlSeconds: 900, monthlyBudgetUsd: 10, defaultWoeid: 1,
    credentialsConfigured: { twitterapi_io: true, x_official: false }, masterKeyConfigured: true,
    pricing: { textCostMicros: 10000, urlCostMicros: 10000, readPageCostMicros: 1000, readConnectionCostMicros: 50 },
    capabilities: { media: true, scheduling: true },
  } }));
  await page.route('**/api/backend/v1/settings/credentials', route => route.fulfill({ json: {
    masterKeyConfigured: true,
    providers: {
      twitterapi_io: { provider: 'twitterapi_io', configured: true, stored: true, source: 'encrypted', fields: { apiKey: { configured: true, suffix: 'R123' } } },
      x_official: { provider: 'x_official', configured: false, stored: false, source: 'none', fields: {} },
    },
  } }));
  await page.route('**/api/backend/v1/settings/test-connection', async route => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({ provider: 'twitterapi_io' });
    requests++;
    await route.fulfill({ json: { connected: cost > 0, verified: cost > 0, estimatedCostUsd: cost, message } });
  });
  await login(page);
  await page.goto('/settings');
  const credential = page.locator('section[aria-labelledby="credential-twitterapi_io-title"]');
  const notice = credential.getByRole('status');
  await credential.getByRole('button', { name: '验证连接', exact: true }).click();
  await expect(notice).toContainText('读取服务连接已验证。');
  expect(requests).toBe(1);
  await page.getByTestId('language-select').selectOption('en');
  await expect(notice).toHaveText('Read service connection verified. Estimated cost: $0.00005.');
  await page.getByTestId('language-select').selectOption('ja');
  await expect(notice).toHaveText('取得サービスの接続を確認しました。 今回の推定費用は $0.00005 です。');
  await page.getByTestId('language-select').selectOption('ko');
  const koreanCost = new Intl.NumberFormat('ko', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(cost);
  await expect(notice).toHaveText(`조회 서비스 연결을 확인했습니다. 이번 예상 비용은 ${koreanCost}입니다.`);
  expect(requests).toBe(1);
  message = '已验证连接：@xpulse_test';
  await credential.getByRole('button', { name: '연결 확인', exact: true }).click();
  await expect(notice).toContainText('연결 확인됨: @xpulse_test');
  await page.getByTestId('language-select').selectOption('en');
  await expect(notice).toHaveText('Connection verified: @xpulse_test Estimated cost: $0.00005.');
  message = '当前为 Mock 模式，未向真实服务发起验证。';
  cost = 0;
  await credential.getByRole('button', { name: 'Verify connection', exact: true }).click();
  await expect(notice).toHaveText('Mock mode is active. No verification request was sent to the live service.');
  await page.getByTestId('language-select').selectOption('ja');
  await expect(notice).toHaveText('Mock モードです。実際のサービスには接続確認を送信していません。');
  expect(requests).toBe(3);
});
