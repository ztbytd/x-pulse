import { expect, test, type Page } from '@playwright/test';
import type { AutoPlan, AutoRun } from '../apps/web/src/lib/automation-types';
import type { Post, ScheduledPost, Settings } from '../apps/web/src/lib/types';

const planId = 'd621f061-74bb-42c4-9893-21da952c7c7a';
const runId = '1d0e132f-6585-4e95-889d-6cce6a22f79b';
const scheduleId = '960f1857-9a66-4b5c-858e-103d6f597a20';
const text = '这次更新真正省下的是来回切换工具的时间。你更在意功能数量，还是每天少点几次按钮？';
const sourcePost: Post = { id: '1234567890123456789', text: '原帖全文。'.repeat(35) + '这里是原帖结尾。', authorHandle: 'product_observer', authorName: '产品观察者', lang: 'zh', likes: 2600, retweets: 120, replies: 80, views: 90000, createdAt: '2026-12-07T01:00:00.000Z', url: 'https://x.com/product_observer/status/1234567890123456789', mediaUrls: [], isReply: false, isRetweet: false, media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/approval-test.jpg', altText: '产品更新截图' }, { type: 'video', url: 'https://video.twimg.com/approval-test.mp4', previewUrl: 'https://pbs.twimg.com/media/approval-poster.jpg', altText: '产品演示视频' }] };

function dayAt(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)!.value).join('-');
}
const targetDay = dayAt(new Date(Date.now() + 86400000));
const sendTime = new Date(targetDay + 'T12:00:00+08:00').toISOString();

async function setup(page: Page, options: { generated?: boolean; queued?: boolean } = {}) {
  const now = new Date().toISOString();
  let plans: AutoPlan[] = [{ id: planId, mode: 'mock', revision: 1, archived: false, createdAt: now, updatedAt: now, name: '热门观察', keywords: ['产品更新'], prompt: '写自己的观察，用自然口语。', enabled: false, dailyCount: 1, timezone: 'Asia/Shanghai', startDate: dayAt(new Date()), endDate: null, scheduleMode: 'fixed', fixedTimes: ['12:00'], windowStart: '10:00', windowEnd: '22:00', intervalMinutes: 180, minIntervalMinutes: 60, language: 'zh-CN', maxWeightedLength: 280, allowLinks: false, hashtags: [], forbiddenWords: [], excludedKeywords: [], forbiddenTopics: [], runMode: 'review', recency: 'day', useXHotPosts: true, hotPostWindowHours: 24, hotPostMinLikes: 100, hotPostMinViews: 1000 }];
  const makeRun = (): AutoRun => ({ id: runId, planId, mode: 'mock', day: targetDay, slot: 0, planRevision: 1, scheduledAt: sendTime, status: 'draft', content: text, topic: '工具使用体验', sources: [{ id: 'x-source-1', title: '产品更新观察', url: sourcePost.url, content: sourcePost.text, publishedAt: sourcePost.createdAt, xPost: sourcePost }], sourceIds: ['x-source-1'], checks: ['来源检查通过', '禁词检查通过'], reason: null, publishedTaskId: null, publishedTweetId: null, attempts: 0, createdAt: now, updatedAt: now });
  let runs: AutoRun[] = options.generated || options.queued ? [makeRun()] : [];
  let scheduled: ScheduledPost[] = [];
  const counters = { approvals: 0, directSend: 0, generated: 0 };
  let savedInput: Record<string, unknown> | null = null;
  function enqueue() {
    runs[0] = { ...runs[0], status: 'queued', queuedScheduleId: scheduleId, confirmedAt: now, updatedAt: new Date().toISOString() };
    scheduled = [{ id: scheduleId, mode: 'mock', content: runs[0].content, scheduledAt: runs[0].scheduledAt, sourcePosts: [sourcePost], allowUrl: false, splitUrlToReply: false, mediaIds: [], mediaVersions: [], status: 'scheduled', attempts: 0, nextAttemptAt: null, error: null, createdAt: now, updatedAt: now }];
  }
  if (options.queued) enqueue();
  const settings: Settings = { mode: 'mock', storageMode: 'memory', cacheTtlSeconds: 900, monthlyBudgetUsd: 10, defaultWoeid: 1, credentialsConfigured: { twitterapi_io: true, x_official: false }, pricing: { textCostMicros: 100, urlCostMicros: 100, readPageCostMicros: 100 }, capabilities: { media: true, scheduling: true } };
  await page.route('https://pbs.twimg.com/**', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="180"><rect width="300" height="180" fill="#dae1ff"/></svg>' }));
  await page.route('https://video.twimg.com/**', route => route.fulfill({ contentType: 'video/mp4', body: '' }));
  await page.route('**/api/backend/v1/settings', route => route.fulfill({ json: settings }));
  await page.route('**/api/backend/v1/settings/ai', route => route.fulfill({ json: { settings: { configured: true } } }));
  // X research must remain usable without a configured web search service.
  await page.route('**/api/backend/v1/settings/search', route => route.fulfill({ json: { settings: { provider: 'tavily', providers: { tavily: { configured: false } } } } }));
  await page.route('**/api/backend/v1/posts/tasks', route => route.fulfill({ json: { tasks: [] } }));
  await page.route('**/api/backend/v1/drafts', route => route.fulfill({ json: { drafts: [] } }));
  await page.route('**/api/backend/v1/posts/scheduled', route => route.fulfill({ json: { scheduled } }));
  await page.route('**/api/backend/v1/posts/publish', route => { counters.directSend++; return route.abort(); });
  await page.route('**/api/backend/v1/posts/schedule', route => { counters.directSend++; return route.abort(); });
  await page.route('**/api/backend/v1/automation/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path.endsWith('/plans')) {
      if (request.method() === 'POST') {
        savedInput = request.postDataJSON();
        const plan = { ...plans[0], ...savedInput, id: '771b2ce0-e058-42fc-918c-11745620ddfa' } as AutoPlan;
        plans = [...plans, plan]; return route.fulfill({ json: { plan } });
      }
      return route.fulfill({ json: { plans } });
    }
    if (path.endsWith('/generate-day')) { counters.generated++; runs = [makeRun()]; return route.fulfill({ json: { runs } }); }
    if (path.endsWith('/approve')) {
      counters.approvals++; const input = request.postDataJSON();
      runs[0] = { ...runs[0], content: input.content ?? runs[0].content, scheduledAt: input.scheduledAt ?? runs[0].scheduledAt };
      enqueue(); return route.fulfill({ json: { run: runs[0], scheduled: scheduled[0], queued: true } });
    }
    if (path.endsWith('/runs')) return route.fulfill({ json: { runs: runs.filter(run => run.day === new URL(request.url()).searchParams.get('day')) } });
    return route.fulfill({ status: 404, json: { error: { message: 'Unexpected approval UI route' } } });
  });
  await page.goto('/login');
  await page.getByRole('textbox', { name: '管理员账号', exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('xpulse-demo');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page).toHaveURL(/\/hot$/);
  return { counters, savedInput: () => savedInput };
}

test('saves compact X hot-post filters with confirmation as the default execution mode', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/automation');
  await page.getByRole('button', { name: '新建计划', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '执行方式', exact: true })).toHaveValue('review');
  const hot = page.getByLabel('筛选 X 热帖生成', { exact: true });
  await expect(hot).not.toBeChecked(); await hot.check();
  await expect(page.getByLabel('最低点赞', { exact: true })).toHaveValue('100');
  await expect(page.getByLabel('最低浏览', { exact: true })).toHaveValue('1000');
  await page.getByRole('combobox', { name: '热帖时间范围', exact: true }).selectOption('168');
  await page.getByLabel('最低点赞', { exact: true }).fill('300');
  await page.getByLabel('最低浏览', { exact: true }).fill('5000');
  await page.getByLabel('计划名称', { exact: true }).fill('新热点计划');
  await page.getByLabel('关键词', { exact: true }).fill('AI 工具');
  await page.getByRole('button', { name: '保存计划', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('计划已保存');
  expect(state.savedInput()).toMatchObject({ runMode: 'review', enabled: false, useXHotPosts: true, hotPostWindowHours: 168, hotPostMinLikes: 300, hotPostMinViews: 5000 });
  expect(state.counters.directSend).toBe(0);
});

test('persists candidates without scheduling and confirms edited text exactly once into the workbench', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/automation');
  await page.getByLabel('查看排期日期').fill(targetDay);
  await page.getByRole('button', { name: '生成候选稿', exact: true }).click();
  const preview = page.locator('#automatic-post-preview');
  await expect(preview.getByLabel('待确认正文', { exact: true })).toHaveValue(text);
  await expect(preview.getByRole('img', { name: '产品更新截图' })).toBeVisible();
  await expect(preview.locator('video')).toHaveAttribute('controls', '');
  await expect(preview.locator('video')).not.toHaveAttribute('autoplay');
  expect(state.counters).toMatchObject({ generated: 1, approvals: 0, directSend: 0 });
  await page.reload();
  await page.getByLabel('查看排期日期').fill(targetDay);
  await expect(preview.getByLabel('待确认正文', { exact: true })).toHaveValue(text);
  const edited = '我更关心这次更新省了几次点击。你会因为少几步操作换工具吗？';
  await preview.getByLabel('待确认正文', { exact: true }).fill(edited);
  await preview.getByRole('button', { name: '确认加入待发送', exact: true }).click();
  await expect(preview.getByRole('button', { name: '已加入待发送', exact: true })).toBeDisabled();
  await expect(preview.getByRole('button', { name: '确认加入待发送', exact: true })).toHaveCount(0);
  expect(state.counters.approvals).toBe(1); expect(state.counters.directSend).toBe(0);
  await preview.getByRole('link', { name: '前往待发送' }).click();
  await expect(page).toHaveURL(/\/compose\?tab=scheduled$/);
  await page.getByRole('button', { name: '预览排期 ' + scheduleId, exact: true }).click();
  const workbench = page.getByTestId('post-preview');
  await expect(workbench.getByRole('heading', { name: '排期预览', exact: true })).toBeVisible();
  await expect(workbench).toContainText(edited);
  await expect(workbench).toContainText('这里是原帖结尾');
  await expect(workbench.getByRole('img', { name: '产品更新截图' })).toBeVisible();
  await expect(workbench.locator('video')).toHaveAttribute('src', 'https://video.twimg.com/approval-test.mp4');
  await expect(workbench).toContainText('不会自动上传原帖媒体');
});

test('pending previews preserve unsent editor text and provide complete source text and controlled video', async ({ page }) => {
  await setup(page, { queued: true });
  await page.goto('/compose?tab=scheduled');
  await page.getByLabel('帖子正文', { exact: true }).fill('我正在编辑的下一条帖子');
  await page.getByRole('button', { name: '预览排期 ' + scheduleId, exact: true }).click();
  const preview = page.getByTestId('post-preview');
  await expect(preview).toContainText(text);
  await expect(page.getByLabel('帖子正文', { exact: true })).toHaveValue('我正在编辑的下一条帖子');
  expect(await preview.locator('article p').evaluate(element => getComputedStyle(element).webkitLineClamp)).toBe('none');
  await expect(preview.locator('video')).toHaveAttribute('preload', 'none');
  await expect(preview.getByRole('link', { name: '原帖', exact: true })).toHaveAttribute('href', sourcePost.url);
  await preview.getByRole('button', { name: '返回实时预览', exact: true }).click();
  await expect(preview).toContainText('我正在编辑的下一条帖子');
  await expect(preview.locator('video')).toHaveCount(0);
});

test('keeps candidate editing and source media inside a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page, { generated: true });
  await page.goto('/automation');
  await page.getByLabel('查看排期日期').fill(targetDay);
  await page.getByRole('button', { name: '预览任务 ' + runId, exact: true }).click();
  const preview = page.locator('#automatic-post-preview');
  await expect(preview.getByLabel('待确认正文', { exact: true })).toBeVisible();
  await expect(preview.locator('video')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  expect(await page.getByRole('heading', { name: '自动发帖', exact: true }).evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeLessThanOrEqual(20);
});

test('plays a browser-recorded source video in the pending preview without autoplay or changing editor content', async ({ page }) => {
  const state = await setup(page, { queued: true });
  const recording = await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 90;
    if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') throw new Error('当前测试浏览器不支持原生画布录制。');
    const mimeType = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp8', 'video/webm']
      .find(type => MediaRecorder.isTypeSupported(type) && document.createElement('video').canPlayType(type));
    if (!mimeType) throw new Error('当前测试浏览器没有可录制并播放的 MP4/WebM 格式。');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前测试浏览器无法创建画布。');
    let frame = 0;
    const draw = () => {
      context.fillStyle = frame++ % 2 ? '#3158d4' : '#e4a940'; context.fillRect(0, 0, 160, 90);
      context.fillStyle = '#ffffff'; context.fillRect(10 + frame % 5 * 20, 25, 30, 30);
    };
    draw();
    const stream = canvas.captureStream(24);
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks: Blob[] = [];
    const finished = new Promise<void>((resolve, reject) => {
      recorder.addEventListener('dataavailable', event => { if (event.data.size) chunks.push(event.data); });
      recorder.addEventListener('stop', () => resolve(), { once: true });
      recorder.addEventListener('error', () => reject(new Error('浏览器原生视频录制失败。')), { once: true });
    });
    const timer = window.setInterval(draw, 80);
    try {
      recorder.start();
      await new Promise(resolve => window.setTimeout(resolve, 900));
      recorder.stop(); await finished;
      const body = new Blob(chunks, { type: recorder.mimeType });
      return { contentType: recorder.mimeType, bytes: Array.from(new Uint8Array(await body.arrayBuffer())) };
    } finally {
      window.clearInterval(timer); stream.getTracks().forEach(track => track.stop());
    }
  });
  expect(recording.bytes.length).toBeGreaterThan(100);
  let mediaRequests = 0;
  await page.route('https://video.twimg.com/**', route => {
    mediaRequests++;
    return route.fulfill({ contentType: recording.contentType, body: Buffer.from(recording.bytes) });
  });
  await page.goto('/compose?tab=scheduled');
  const editorText = '这条正文仍在编辑，查看来源视频后也要保持。';
  const editor = page.getByLabel('帖子正文', { exact: true });
  await editor.fill(editorText);
  await page.getByRole('button', { name: '预览排期 ' + scheduleId, exact: true }).click();
  const video = page.getByTestId('post-preview').locator('video');
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute('controls', '');
  await expect(video).not.toHaveAttribute('autoplay');
  expect(await video.evaluate(element => {
    const media = element as HTMLVideoElement;
    return { paused: media.paused, currentTime: media.currentTime };
  })).toEqual({ paused: true, currentTime: 0 });
  const playback = await video.evaluate(async element => {
    const media = element as HTMLVideoElement;
    const metadata = media.readyState >= HTMLMediaElement.HAVE_METADATA ? Promise.resolve()
      : new Promise<void>(resolve => media.addEventListener('loadedmetadata', () => resolve(), { once: true }));
    media.muted = true;
    await Promise.all([metadata, media.play()]);
    return { readyState: media.readyState, width: media.videoWidth, height: media.videoHeight, paused: media.paused };
  });
  expect(playback).toMatchObject({ width: 160, height: 90, paused: false });
  expect(playback.readyState).toBeGreaterThanOrEqual(2); // HAVE_CURRENT_DATA
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0.15);
  await video.evaluate(element => (element as HTMLVideoElement).pause());
  await expect(editor).toHaveValue(editorText);
  expect(mediaRequests).toBeGreaterThan(0);
  expect(state.counters.directSend).toBe(0);
});
