import { expect, test, type Page } from '@playwright/test';

const planId = 'c26122d3-65f0-4fe2-94eb-08f7302145e3';
const runId = '245d4ca5-c843-4138-b45e-11afdb267a20';
const source = { id: 'source-1', title: '产品更新公告', url: 'https://example.com/update', content: '今天的公开产品公告说明了新功能的具体变化。'.repeat(8), publishedAt: '2026-12-07T00:00:00.000Z' };
function fixtures() {
  const ai = { baseUrl: 'https://model.example.test/v1', model: '', systemPrompt: '用自然口语写事实、观点和理由，不使用防御性描述或自我辩护。', temperature: 0.7, maxOutputTokens: 1024, estimatedCostMicros: 20000, configured: false, apiKeySuffix: null as string | null };
  const provider = (baseUrl: string) => ({ baseUrl, estimatedCostMicros: 1000, configured: false, apiKeySuffix: null as string | null });
  const search = { provider: 'deepseek', maxResults: 5, providers: { deepseek: provider('https://api.deepseek.com'), tavily: provider('https://api.tavily.com'), exa: provider('https://api.exa.ai'), brave: provider('https://api.search.brave.com/res/v1') } };
  return { ai, search };
}
async function login(page: Page) {
  await page.goto('/login');
  await page.getByRole('textbox', { name: '管理员账号', exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('xpulse-demo');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page).toHaveURL(/\/hot$/);
}

test.beforeEach(async ({ page }) => { page.on('dialog', dialog => dialog.accept()); });

test('keeps one compatible model interface and independent masked search credentials', async ({ page }) => {
  const { ai, search } = fixtures();
  let modelRequests = 0;
  let publishRequests = 0;
  await page.route('**/api/backend/v1/posts/publish', route => { publishRequests++; return route.abort(); });
  await page.route('**/api/backend/v1/settings/ai**', async route => {
    const request = route.request(), pathname = new URL(request.url()).pathname;
    if (pathname.endsWith('/models')) { modelRequests++; return route.fulfill({ json: { models: ['compatible-test-model'] } }); }
    if (pathname.endsWith('/test')) return route.fulfill({ json: { text: '这是一次模型连接测试。' } });
    if (request.method() === 'PUT') {
      const body = request.postDataJSON();
      if (body.apiKey) ai.apiKeySuffix = body.apiKey.slice(-4);
      for (const key of ['baseUrl', 'model', 'systemPrompt', 'temperature', 'maxOutputTokens', 'estimatedCostMicros'] as const) (ai as Record<string, unknown>)[key] = body[key];
      ai.configured = Boolean(ai.apiKeySuffix && ai.model);
    }
    return route.fulfill({ json: { settings: ai, masterKeyConfigured: true } });
  });
  await page.route('**/api/backend/v1/settings/search**', async route => {
    const request = route.request(), pathname = new URL(request.url()).pathname;
    if (pathname.endsWith('/test')) return route.fulfill({ json: { sources: [source] } });
    if (request.method() === 'PUT') {
      const body = request.postDataJSON();
      search.provider = body.provider; search.maxResults = body.maxResults;
      const current = search.providers[body.provider as keyof typeof search.providers];
      current.baseUrl = body.baseUrl; current.estimatedCostMicros = body.estimatedCostMicros;
      if (body.apiKey) current.apiKeySuffix = body.apiKey.slice(-4);
      current.configured = Boolean(current.apiKeySuffix);
    }
    return route.fulfill({ json: { settings: search, masterKeyConfigured: true } });
  });
  await login(page); await page.goto('/settings');
  const aiCard = page.locator('section[aria-labelledby="ai-model-title"]');
  await expect(aiCard.getByLabel('接口类型', { exact: true })).toHaveValue('OpenAI 兼容接口');
  await aiCard.getByLabel('AI API Key', { exact: true }).fill('fake-ai-secret-1234');
  await aiCard.getByRole('button', { name: '保存模型配置', exact: true }).click();
  await expect(aiCard.getByRole('status')).toContainText('已保存');
  await expect(aiCard.getByLabel('AI API Key', { exact: true })).toHaveAttribute('placeholder', '••••1234（已保存）');
  await expect(aiCard.getByRole('button', { name: '获取模型列表', exact: true })).toBeEnabled();
  await aiCard.getByRole('button', { name: '获取模型列表', exact: true }).click();
  await expect(aiCard.getByRole('status')).toContainText('已读取模型列表');
  expect(modelRequests).toBe(1);
  await aiCard.getByLabel('模型名称', { exact: true }).fill('compatible-test-model');
  await aiCard.getByRole('button', { name: '保存模型配置', exact: true }).click();
  await expect(aiCard.getByRole('button', { name: '测试生成', exact: true })).toBeEnabled();
  await aiCard.getByRole('button', { name: '测试生成', exact: true }).click();
  await expect(aiCard.getByText('这是一次模型连接测试。', { exact: true })).toBeVisible();
  const searchCard = page.locator('section[aria-labelledby="research-service-title"]');
  await expect(searchCard.getByLabel('测试关键词')).toHaveAttribute('maxlength', '128');
  await expect(searchCard.getByLabel('检索服务')).toHaveValue('deepseek');
  await searchCard.getByLabel('检索 API Key', { exact: true }).fill('fake-deepseek-key-5678');
  await searchCard.getByRole('button', { name: '保存检索配置', exact: true }).click();
  await expect(searchCard.getByRole('status')).toContainText('已保存');
  await searchCard.getByLabel('检索服务').selectOption('tavily');
  await expect(searchCard.getByLabel('检索 API Key', { exact: true })).toHaveAttribute('placeholder', '输入 API Key');
  await searchCard.getByLabel('检索 API Key', { exact: true }).fill('fake-tavily-key-9999');
  await searchCard.getByRole('button', { name: '保存检索配置', exact: true }).click();
  await expect(searchCard.getByRole('status')).toContainText('已保存');
  await searchCard.getByLabel('检索服务').selectOption('deepseek');
  await expect(searchCard.getByLabel('检索 API Key', { exact: true })).toHaveAttribute('placeholder', '••••5678（已保存）');
  await searchCard.getByRole('button', { name: '保存检索配置', exact: true }).click();
  await searchCard.getByLabel('测试关键词').fill('产品更新');
  await searchCard.getByRole('button', { name: '测试检索', exact: true }).click();
  await expect(searchCard.getByRole('link', { name: '产品更新公告' })).toBeVisible();
  expect(await page.locator('body').textContent()).not.toContain('fake-ai-secret-1234');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('fake-deepseek-key-5678');
  expect(publishRequests).toBe(0);
});

test('creates a paused plan, previews generated content, and manages a queue without sending a post', async ({ page }) => {
  const { ai, search } = fixtures();
  ai.model = 'compatible-test-model'; ai.configured = true; ai.apiKeySuffix = '1234';
  search.providers.deepseek.configured = true; search.providers.deepseek.apiKeySuffix = '5678';
  let plans: Record<string, unknown>[] = [];
  let runs: Record<string, unknown>[] = [];
  let publishes = 0;
  let trialStatus: 'draft' | 'skipped' | 'failed' = 'draft';
  await page.route('**/api/backend/v1/posts/publish', route => { publishes++; return route.abort(); });
  await page.route('**/api/backend/v1/settings/ai', route => route.fulfill({ json: { settings: ai, masterKeyConfigured: true } }));
  await page.route('**/api/backend/v1/settings/search', route => route.fulfill({ json: { settings: search, masterKeyConfigured: true } }));
  await page.route('**/api/backend/v1/automation/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    const now = new Date().toISOString();
    if (path.endsWith('/plans')) {
      if (request.method() === 'POST') {
        const input = request.postDataJSON(); expect(input.enabled).toBe(false);
        plans = [{ ...input, id: planId, mode: 'mock', revision: 1, archived: false, createdAt: now, updatedAt: now }];
        return route.fulfill({ json: { plan: plans[0] } });
      }
      return route.fulfill({ json: { plans } });
    }
    if (path.endsWith('/preview-day')) {
      runs = [{ id: runId, planId, mode: 'mock', day: request.postDataJSON().day, slot: 0, planRevision: 1, scheduledAt: new Date(Date.now() + 3600000).toISOString(), status: 'pending', content: '', topic: '', sources: [], sourceIds: [], checks: [], reason: null, publishedTaskId: null, publishedTweetId: null, attempts: 0, createdAt: now, updatedAt: now }];
      return route.fulfill({ json: { runs } });
    }
    if (path.endsWith('/trial')) return route.fulfill({ json: { run: { ...runs[0], id: 'trial-run', status: trialStatus, reason: trialStatus === 'skipped' ? '资料不足，保留本次空缺。' : trialStatus === 'failed' ? '检索服务暂不可用。' : null, topic: '产品更新观察', content: trialStatus === 'draft' ? '这次更新把操作步骤缩短了，实际体验值得继续观察。' : '', sources: [source], sourceIds: [source.id], checks: ['来源检查通过', '禁词检查通过'] } } });
    if (path.endsWith('/runs')) return route.fulfill({ json: { runs } });
    if (path.endsWith('/skip')) { runs[0].status = 'skipped'; runs[0].reason = '已手动跳过'; return route.fulfill({ json: { run: runs[0] } }); }
    if (path.endsWith('/runs/' + runId)) { runs[0].scheduledAt = request.postDataJSON().scheduledAt; return route.fulfill({ json: { run: runs[0] } }); }
    if (path.endsWith('/plans/' + planId)) {
      if (request.method() === 'DELETE') plans[0].archived = true;
      else plans[0] = { ...plans[0], ...request.postDataJSON(), revision: Number(plans[0].revision) + 1 };
      return route.fulfill({ json: { plan: plans[0] } });
    }
    return route.fulfill({ status: 404, json: { error: { message: 'Unexpected UI test route' } } });
  });
  await login(page); await page.goto('/automation');
  await page.getByRole('button', { name: '新建计划', exact: true }).click();
  await page.getByLabel('计划名称', { exact: true }).fill('产品观察');
  await page.getByLabel('每天篇数', { exact: true }).fill('2');
  await page.getByRole('combobox', { name: '时间安排', exact: true }).selectOption('fixed');
  await page.getByLabel('发布时间').fill('10:00, 20:00');
  await page.getByLabel('关键词', { exact: true }).fill('产品设计\n开发工具');
  await page.getByLabel('内容提示词', { exact: true }).fill('口语化分享有依据的观察，不写防御性描述。');
  await page.getByRole('button', { name: '保存计划', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('当前暂停');
  await expect(page.getByRole('button', { name: '启用计划 产品观察', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '生成当日排期', exact: true }).click();
  await expect(page.getByRole('button', { name: '跳过任务 ' + runId, exact: true })).toBeVisible();
  await page.getByRole('button', { name: '试运行', exact: true }).click();
  const preview = page.locator('#automatic-post-preview');
  await expect(preview.getByRole('heading', { name: '试运行预览', exact: true })).toBeInViewport();
  await expect(preview).toBeFocused();
  await expect(preview).toContainText('这次更新把操作步骤缩短了');
  await expect(preview.getByRole('link', { name: '产品更新公告' })).toHaveAttribute('href', source.url);
  trialStatus = 'skipped';
  await page.getByRole('button', { name: '试运行', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('本次试运行已跳过');
  await expect(page.getByRole('status')).not.toContainText('已生成草稿');
  await expect(preview).toContainText('资料不足，保留本次空缺');
  trialStatus = 'failed';
  await page.getByRole('button', { name: '试运行', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('试运行未完成');
  await expect(preview).toContainText('检索服务暂不可用');
  await page.getByRole('button', { name: '调整任务时间 ' + runId, exact: true }).click();
  await expect(page.getByText(/新时间（浏览器本地时间，时区：/)).toBeVisible();
  await page.getByLabel('调整后的发布时间', { exact: true }).fill('2026-12-08T18:30');
  await page.getByRole('button', { name: '保存时间', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('已调整');
  await page.getByRole('button', { name: '跳过任务 ' + runId, exact: true }).click();
  await expect(preview).toContainText('已手动跳过');
  await page.getByRole('button', { name: '启用计划 产品观察', exact: true }).click();
  await expect(page.getByRole('button', { name: '暂停计划 产品观察', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '暂停计划 产品观察', exact: true }).click();
  await expect(page.getByRole('button', { name: '启用计划 产品观察', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '归档计划 产品观察', exact: true }).click();
  await expect(page.getByRole('button', { name: '启用计划 产品观察', exact: true })).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('发帖工作台的发布记录');
  expect(publishes).toBe(0);
});

test('keeps automatic posting forms compact on a phone', async ({ page }) => {
  const { ai, search } = fixtures();
  await page.route('**/api/backend/v1/settings/ai', route => route.fulfill({ json: { settings: ai, masterKeyConfigured: true } }));
  await page.route('**/api/backend/v1/settings/search', route => route.fulfill({ json: { settings: search, masterKeyConfigured: true } }));
  await page.route('**/api/backend/v1/automation/plans', route => route.fulfill({ json: { plans: [] } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page); await page.goto('/automation');
  await page.getByRole('button', { name: '新建计划', exact: true }).click();
  await page.getByText('内容与过滤规则', { exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  expect(await page.getByRole('heading', { name: '自动发帖', exact: true }).evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeLessThanOrEqual(20);
  await expect(page.getByRole('button', { name: '保存计划', exact: true })).toBeVisible();
});
