export const locales = ['zh-CN', 'en', 'ja', 'ko', 'es'] as const;
export type Locale = typeof locales[number];
export type ForeignLocale = Exclude<Locale, 'zh-CN'>;
export type TranslationEntries = Record<string, Record<ForeignLocale, string>>;
export type MessageParams = Record<string, string | number>;
export type MessageScope = 'common' | 'settings' | 'automation' | 'content';
export const localeNames: Record<Locale, string> = { 'zh-CN': '简体中文', en: 'English', ja: '日本語', ko: '한국어', es: 'Español' };
export const localeCookie = 'xpulse_locale';
export const localeStorageKey = 'xpulse-locale:v1';
export function isLocale(value: unknown): value is Locale { return typeof value === 'string' && (locales as readonly string[]).includes(value); }
export function resolveLocale(value: unknown): Locale { return isLocale(value) ? value : 'zh-CN'; }
