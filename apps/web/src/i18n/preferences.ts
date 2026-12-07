import { appPath } from '../lib/paths';
import { isLocale, localeCookie, localeStorageKey, type Locale } from './types';

export function localeFromCookie(cookie: string): Locale | null {
  const value = cookie.split(';').map(part => part.trim()).find(part => part.startsWith(`${localeCookie}=`))?.slice(localeCookie.length + 1);
  return isLocale(value) ? value : null;
}
export function getBrowserLocale(): Locale {
  if (typeof document === 'undefined') return 'zh-CN';
  return isLocale(document.documentElement.lang) ? document.documentElement.lang : localeFromCookie(document.cookie) ?? 'zh-CN';
}
export function preferenceCookie(locale: Locale, secure = false): string {
  return `${localeCookie}=${locale}; Path=${appPath('/')}; Max-Age=31536000; SameSite=Lax${secure ? '; Secure' : ''}`;
}
export function savePreference(locale: Locale) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  document.cookie = preferenceCookie(locale, window.location.protocol === 'https:');
  try { localStorage.setItem(localeStorageKey, locale); } catch { /* Cookie persistence also supports browsers without local storage. */ }
}
