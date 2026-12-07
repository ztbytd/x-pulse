import { expect, test } from '@playwright/test';

test('persists localized SSR, navigation and errors under the deployment prefix', async ({page, context}) => {
  await page.goto('/x-pulse/login');
  await page.getByTestId('language-select').selectOption('en');
  await page.getByLabel('Username', {exact:true}).fill('admin');
  await page.getByLabel('Password', {exact:true}).fill('xpulse-demo');
  await page.getByRole('button', {name:'Sign in', exact:true}).click();
  await expect(page).toHaveURL(/\/x-pulse\/hot$/);
  await page.getByRole('navigation').getByRole('link', {name:'Settings', exact:true}).click();
  await expect(page).toHaveURL(/\/x-pulse\/settings$/);
  await page.getByTestId('language-select').selectOption('ja');
  await page.reload();
  await expect(page.getByRole('heading', {level:1})).toHaveText('システム設定');
  expect((await context.cookies()).find(cookie => cookie.name === 'xpulse_locale')).toMatchObject({path:'/x-pulse/', value:'ja'});
  const html = await (await page.request.get('/x-pulse/settings')).text();
  expect(html).toContain('<html lang="ja"');
  await page.getByRole('button', {name:'ログアウト', exact:true}).click();
  await expect(page).toHaveURL(/\/x-pulse\/login$/);
  await expect(page.getByRole('heading', {level:1})).toHaveText('管理者ログイン');
});
