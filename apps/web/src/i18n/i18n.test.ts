import { describe, expect, it } from 'vitest';
import { catalogs, interpolate, translate } from './catalog';
import { errorCodeSources, errorMessages } from './messages/errors';
import { isLocale, locales, resolveLocale, type MessageScope, type TranslationEntries } from './types';
import { localeFromCookie, preferenceCookie } from './preferences';
import { dateTime, number, relativeTime, usd } from '../lib/format';
import { ApiError, errorCodeMessage, errorMessage } from '../lib/api';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

describe('translation catalogs', () => {
  const placeholders = (message: string) => [...new Set([...message.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map(match => match[1]))].sort();
  for (const [scope, entries] of Object.entries({...catalogs, errors: errorMessages})) {
    it(`${scope} has complete translations and matching named placeholders`, () => {
      expect(Object.keys(entries).length).toBeGreaterThan(0);
      for (const [source, translations] of Object.entries(entries as TranslationEntries)) {
        expect(source.trim()).not.toBe('');
        for (const locale of locales.filter(value => value !== 'zh-CN')) {
          expect(translations[locale], `${scope}: ${source} (${locale})`).toBeTruthy();
          expect(placeholders(translations[locale]), `${source} (${locale})`).toEqual(placeholders(source));
        }
      }
    });
  }
  it('registers literal interface translations used by every page and component', () => {
    const root = new URL('../', import.meta.url);
    function files(path: string): string[] { return readdirSync(path, {withFileTypes: true}).flatMap(entry => entry.isDirectory() ? files(join(path, entry.name)) : entry.name.endsWith('.tsx') ? [join(path, entry.name)] : []); }
    const missing: string[] = [];
    for (const path of files(fileURLToPath(root))) {
      const text = readFileSync(path, 'utf8');
      const scope = /useI18n\('([^']+)'\)/.exec(text)?.[1] as MessageScope | undefined;
      const known = new Set([...Object.keys(catalogs.common), ...Object.keys(errorMessages), ...Object.keys(catalogs[scope ?? 'common'])]);
      const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      function visit(node: ts.Node) {
        if ((ts.isJsxText(node) || ts.isStringLiteral(node) && ts.isJsxAttribute(node.parent)) && /\p{Script=Han}/u.test(node.text)) missing.push(`${path}: raw interface text: ${node.text.trim()}`);
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't') {
          const arg = node.arguments[0];
          if (arg && ts.isStringLiteralLike(arg) && /\p{Script=Han}/u.test(arg.text) && !known.has(arg.text)) missing.push(`${path.split(/[\\/]/).slice(-2).join('/')}: ${arg.text}`);
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
    expect(missing).toEqual([]);
  });
  it('interpolates complete templates without changing user values', () => {
    expect(interpolate('Hello {name}, {count} posts', {name:'中文用户', count:3})).toBe('Hello 中文用户, 3 posts');
    expect(interpolate('{missing}', {})).toBe('{missing}');
    expect(translate('已用', 'en')).toBe('Used');
    expect(translate('Used', 'ja')).toBe('使用済み');
    expect(translate('custom source content 中文', 'en')).toBe('custom source content 中文');
    for (const [scope, entries] of Object.entries(catalogs)) {
      for (const [source, translations] of Object.entries(entries)) {
        if (!source.includes('{')) continue;
        const params = Object.fromEntries(placeholders(source).map(name => [name, `value-${name}`]));
        const rendered = translate(source, 'en', params, scope as MessageScope);
        expect(rendered).toBe(interpolate(translations.en, params));
        expect(translate(rendered, 'ja', {}, scope as MessageScope)).toBe(interpolate(translations.ja, params));
      }
    }
  });
});

describe('language preferences and formatting', () => {
  it('accepts only supported locales and falls back to Chinese', () => {
    for (const locale of locales) expect(isLocale(locale)).toBe(true);
    for (const value of [null, undefined, '', 'fr', 'en-US', '<script>']) expect(resolveLocale(value)).toBe('zh-CN');
    expect(localeFromCookie('xpulse_session=private; xpulse_locale=ja; other=1')).toBe('ja');
    expect(localeFromCookie('xpulse_locale=bad; other=1')).toBeNull();
    expect(preferenceCookie('en')).toContain('SameSite=Lax');
    expect(preferenceCookie('ja', true)).toContain('; Secure');
  });
  it('formats numbers, USD, dates and elapsed time by locale', () => {
    expect(number(12500, 'en')).toBe('12.5K');
    expect(number(12500, 'zh-CN')).toBe('1.3万');
    expect(number(12500, 'ja')).toBe('1.3万');
    for (const locale of locales) {
      expect(usd(12.345, 2, locale)).toBe(new Intl.NumberFormat(locale, {style:'currency', currency:'USD', minimumFractionDigits:2, maximumFractionDigits:2}).format(12.345));
      expect(dateTime('2026-12-07T02:34:00Z', 'Asia/Tokyo', locale)).toContain('11:34');
      expect(dateTime('invalid', undefined, locale)).toBe('—');
      expect(relativeTime('invalid', locale)).toBe('—');
    }
    expect(relativeTime('2026-12-07T02:00:00Z', 'en', Date.parse('2026-12-07T02:05:00Z'))).toBe('5 minutes ago');
    expect(relativeTime('2026-12-07T02:00:00Z', 'ja', Date.parse('2026-12-07T02:05:00Z'))).toBe('5 分前');
  });
  it('localizes cached API errors when the display language changes', () => {
    const error = new ApiError(401, 'INVALID_CREDENTIALS', '用户名或密码不正确');
    expect(errorMessage(error, 'en')).toBe(errorCodeMessage('INVALID_CREDENTIALS', 'en'));
    expect(errorMessage(error, 'ja')).toBe(errorCodeMessage('INVALID_CREDENTIALS', 'ja'));
    for (const [code, source] of Object.entries(errorCodeSources)) {
      expect(errorMessages).toHaveProperty(source);
      for (const locale of ['en', 'ja', 'ko', 'es'] as const) {
        const message = errorCodeMessage(code, locale);
        expect(message, code).toBeTruthy();
        expect(message, code).not.toBe(source);
      }
    }
  });
});
