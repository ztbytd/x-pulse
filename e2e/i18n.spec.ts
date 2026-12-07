import { expect, test, type Page } from '@playwright/test';
import { translate } from '../apps/web/src/i18n/catalog';
import { locales } from '../apps/web/src/i18n/types';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('管理员账号', {exact:true}).fill('admin');
  await page.getByLabel('密码', {exact:true}).fill('xpulse-demo');
  await page.getByRole('button', {name:'登录工作台', exact:true}).click();
  await expect(page).toHaveURL(/\/hot$/);
}

test('switches all six pages in five languages and keeps the preference across refresh and sign out', async ({page, context}) => {
  test.setTimeout(120_000);
  const faults: string[] = [];
  page.on('pageerror', error => faults.push(error.message));
  await login(page);
  const pages = [['热门榜单','hot','content'], ['关键词雷达','search','content'], ['发帖工作台','compose','content'], ['自动发帖','automation','automation'], ['费用与配额','billing','settings'], ['系统设置','settings','settings']] as const;
  for (const locale of locales) {
    await page.getByTestId('language-select').selectOption(locale);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.getByRole('navigation')).toHaveAccessibleName(translate('主导航', locale));
    for (const [source, path, scope] of pages) {
      await page.getByRole('navigation').getByRole('link', {name:translate(source, locale), exact:true}).click();
      await expect(page).toHaveURL(new RegExp(`/${path}$`));
      await expect(page.getByRole('heading', {level:1})).toHaveText(translate(source, locale, {}, scope));
      await expect(page.getByTestId('language-select')).toHaveValue(locale);
    }
  }
  await page.reload();
  await expect(page.getByRole('heading', {level:1})).toHaveText('Configuración');
  expect((await context.cookies()).find(cookie => cookie.name === 'xpulse_locale')).toMatchObject({value:'es', path:'/', sameSite:'Lax'});
  expect(await page.evaluate(() => localStorage.getItem('xpulse-locale:v1'))).toBe('es');
  const html = await (await page.request.get('/settings')).text();
  expect(html).toContain('<html lang="es"');
  await page.getByRole('button', {name:'Cerrar sesión', exact:true}).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', {level:1})).toHaveText('Acceso de administrador');
  await expect(page.getByTestId('language-select')).toHaveValue('es');
  expect(faults).toEqual([]);
});

test('localizes cached login errors and keeps entered credentials while switching languages', async ({page}) => {
  await page.goto('/login');
  await page.getByTestId('language-select').selectOption('en');
  await page.getByLabel('Username', {exact:true}).fill('unknown-i18n-user');
  await page.getByLabel('Password', {exact:true}).fill('invalid-i18n-password');
  await page.getByRole('button', {name:'Sign in', exact:true}).click();
  const error = page.locator('.login-error[role="alert"]');
  await expect(error).toHaveText('The username or password is incorrect.');
  const english = await error.innerText();
  await page.getByTestId('language-select').selectOption('ja');
  await expect(page.locator('#admin-username')).toHaveValue('unknown-i18n-user');
  await expect(page.locator('#admin-password')).toHaveValue('invalid-i18n-password');
  await expect(page.getByRole('heading', {level:1})).toHaveText('管理者ログイン');
  await expect(error).not.toHaveText(english);
  await page.getByRole('button', {name:'パスワードを表示', exact:true}).click();
  await expect(page.locator('#admin-password')).toHaveAttribute('type','text');
});

test('uses Chinese for unsupported preferences and accepts cookie persistence when storage is disabled', async ({browser}) => {
  const invalid = await browser.newContext();
  await invalid.addCookies([{name:'xpulse_locale', value:'unsupported', url:'http://127.0.0.1:3100'}]);
  await invalid.addInitScript(() => localStorage.setItem('xpulse-locale:v1', 'unsupported'));
  const page = await invalid.newPage();
  await page.goto('http://127.0.0.1:3100/login');
  await expect(page.getByRole('heading', {level:1})).toHaveText('管理员登录');
  await expect(page.locator('html')).toHaveAttribute('lang','zh-CN');
  await invalid.close();
  const blocked = await browser.newContext();
  await blocked.addInitScript(() => Object.defineProperty(window, 'localStorage', {get() {throw new DOMException('disabled','SecurityError');}}));
  const privatePage = await blocked.newPage();
  await privatePage.goto('http://127.0.0.1:3100/login');
  await privatePage.getByTestId('language-select').selectOption('ja');
  await privatePage.reload();
  await expect(privatePage.getByRole('heading', {level:1})).toHaveText('管理者ログイン');
  await expect(privatePage.getByTestId('language-select')).toHaveValue('ja');
  await blocked.close();
});

test('synchronizes interface language across tabs without signing out', async ({page, context}) => {
  await login(page);
  const other = await context.newPage();
  await other.goto('/settings');
  await expect(other.getByRole('heading', {level:1})).toHaveText('系统设置');
  await page.getByTestId('language-select').selectOption('ko');
  await expect(other.getByTestId('language-select')).toHaveValue('ko');
  await expect(other.getByRole('heading', {level:1})).toHaveText('시스템 설정');
  await expect(page).toHaveURL(/\/hot$/);
  await expect(other).toHaveURL(/\/settings$/);
  await other.close();
});

test('keeps automatic plan inputs and output language separate from the interface language', async ({page}) => {
  await page.setViewportSize({width:390, height:844});
  let writes = 0;
  await page.route('**/api/backend/v1/automation/plans', route => {
    if (route.request().method() !== 'GET') {writes++; return route.abort();}
    return route.fulfill({json:{plans:[]}});
  });
  await login(page);
  await page.goto('/automation');
  await page.getByRole('button', {name:'新建计划', exact:true}).click();
  await page.getByRole('textbox', {name:'计划名称', exact:true}).fill('用户自定义计划 Keep original');
  await page.getByRole('textbox', {name:'关键词', exact:true}).fill('用户关键词\noriginal keyword');
  await page.getByRole('textbox', {name:'内容提示词', exact:true}).fill('保留我的提示词 Keep this instruction.');
  await page.getByText('内容与过滤规则', {exact:true}).click();
  await page.getByRole('combobox', {name:'内容语言', exact:true}).selectOption('ja');
  await page.getByTestId('language-select').selectOption('en');
  await expect(page.getByRole('textbox', {name:translate('计划名称','en',{},'automation'), exact:true})).toHaveValue('用户自定义计划 Keep original');
  await expect(page.getByRole('textbox', {name:translate('关键词','en',{},'automation'), exact:true})).toHaveValue('用户关键词\noriginal keyword');
  await expect(page.getByRole('combobox', {name:translate('内容语言','en',{},'automation'), exact:true})).toHaveValue('ja');
  await page.getByTestId('language-select').selectOption('es');
  await expect(page.getByRole('textbox', {name:translate('内容提示词','es',{},'automation'), exact:true})).toHaveValue('保留我的提示词 Keep this instruction.');
  await expect(page.getByRole('combobox', {name:translate('内容语言','es',{},'automation'), exact:true})).toHaveValue('ja');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect(writes).toBe(0);
});
