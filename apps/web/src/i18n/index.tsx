'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { dateTime, number, relativeTime, usd } from '../lib/format';
import { translate } from './catalog';
import { localeFromCookie, preferenceCookie, savePreference } from './preferences';
import { isLocale, localeStorageKey, type Locale, type MessageParams, type MessageScope } from './types';

const Context = createContext<{locale: Locale; setLocale: (locale: Locale) => void}>({locale: 'zh-CN', setLocale: () => {}});
export function I18nProvider({children, initialLocale = 'zh-CN'}: {children: ReactNode; initialLocale?: Locale}) {
  const [locale, updateLocale] = useState<Locale>(initialLocale);
  const setLocale = useCallback((next: Locale) => {
    if (!isLocale(next)) return;
    savePreference(next); updateLocale(next);
  }, []);
  useEffect(() => {
    const cookie = localeFromCookie(document.cookie);
    let stored: string | null = null;
    try { stored = localStorage.getItem(localeStorageKey); } catch { /* The cookie is sufficient when storage is unavailable. */ }
    setLocale(cookie ?? (isLocale(stored) ? stored : initialLocale));
    const sync = (event: StorageEvent) => { if (event.key === localeStorageKey && isLocale(event.newValue)) { document.documentElement.lang = event.newValue; document.cookie = preferenceFor(event.newValue); updateLocale(event.newValue); } };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [initialLocale, setLocale]);
  const value = useMemo(() => ({locale, setLocale}), [locale, setLocale]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
function preferenceFor(locale: Locale) { return preferenceCookie(locale, window.location.protocol === 'https:'); }

export function useI18n(scope: MessageScope = 'common') {
  const {locale, setLocale} = useContext(Context);
  return useMemo(() => ({
    locale, setLocale,
    t: (message: string, params?: MessageParams) => translate(message, locale, params, scope),
    number: (value: number) => number(value, locale),
    usd: (value: number, maximumFractionDigits = 6) => usd(value, maximumFractionDigits, locale),
    dateTime: (value: string, timeZone?: string) => dateTime(value, timeZone, locale),
    relativeTime: (value: string) => relativeTime(value, locale),
  }), [locale, setLocale, scope]);
}
export type {Locale, MessageParams} from './types';
