import { getBrowserLocale } from '../i18n/preferences';
import type { Locale } from '../i18n/types';

export function number(value: number, locale: Locale = getBrowserLocale()) {
    const threshold = ['zh-CN', 'ja', 'ko'].includes(locale) ? 10000 : 1000;
    return new Intl.NumberFormat(locale, { notation: Math.abs(value) >= threshold ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value);
}
export function usd(value: number, maximumFractionDigits = 6, locale: Locale = getBrowserLocale()) {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: Math.max(2, Math.min(20, maximumFractionDigits)) }).format(value);
}
export function dateTime(value: string, timeZone?: string, locale: Locale = getBrowserLocale()) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '—';
    return new Intl.DateTimeFormat(locale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, ...(timeZone ? {timeZone} : {}) }).format(date);
}
export function relativeTime(value: string, locale: Locale = getBrowserLocale(), now = Date.now()) {
    const date = new Date(value).getTime();
    if (!Number.isFinite(date)) return '—';
    const minutes = Math.max(0, Math.floor((now - date) / 60000));
    if (minutes < 1) return locale === 'zh-CN' ? '刚刚' : new Intl.RelativeTimeFormat(locale, {numeric: 'auto'}).format(0, 'second');
    if (locale === 'zh-CN') return minutes < 60 ? `${minutes} 分钟前` : minutes < 1440 ? `${Math.floor(minutes / 60)} 小时前` : `${Math.floor(minutes / 1440)} 天前`;
    const formatter = new Intl.RelativeTimeFormat(locale, {numeric: 'always'});
    return minutes < 60 ? formatter.format(-minutes, 'minute') : minutes < 1440 ? formatter.format(-Math.floor(minutes / 60), 'hour') : formatter.format(-Math.floor(minutes / 1440), 'day');
}
export function currentMonth() { return new Date().toISOString().slice(0, 7); }
export function safeHttpUrl(value: string) { try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
}
catch {
    return null;
} }
