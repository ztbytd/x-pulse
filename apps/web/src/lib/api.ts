import { appPath } from './paths';
import { translate } from '../i18n/catalog';
import { errorCodeSources } from '../i18n/messages/errors';
import { getBrowserLocale } from '../i18n/preferences';
import type { Locale } from '../i18n/types';

export class ApiError extends Error {
    constructor(public readonly status: number, public readonly code: string, message: string) { super(message); this.name = 'ApiError'; }
}
export function errorCodeMessage(code: string | null | undefined, locale: Locale = getBrowserLocale()): string | null { return code && errorCodeSources[code] ? translate(errorCodeSources[code], locale) : null; }
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
    const formData = typeof FormData !== 'undefined' && options.body instanceof FormData;
    const response = await fetch(appPath(`/api/backend/v1${path}`), { ...options, credentials: 'same-origin', cache: 'no-store', headers: { ...(options.body && !formData ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
    if (response.status === 204)
        return undefined as T;
    let data: unknown;
    try {
        data = await response.json();
    }
    catch {
        throw new ApiError(response.status, 'INVALID_RESPONSE', '服务响应异常，请稍后重试。');
    }
    if (!response.ok) {
        const error = (data as {
            error?: {
                code?: string;
                message?: string;
            };
        }).error;
        if (response.status === 401 && !path.startsWith('/auth/') && typeof window !== 'undefined')
            window.location.assign(appPath('/login'));
        const code = error?.code ?? 'REQUEST_FAILED';
        // Keep a stable source message; display it in the currently selected language.
        throw new ApiError(response.status, code, errorCodeMessage(code, 'zh-CN') ?? error?.message ?? '操作未完成，请稍后重试。');
    }
    return data as T;
}
export function post<T>(path: string, body: unknown) { return api<T>(path, { method: 'POST', body: JSON.stringify(body) }); }
export function errorMessage(error: unknown, locale: Locale = getBrowserLocale()): string {
    if (error instanceof ApiError) return errorCodeMessage(error.code, locale) ?? translate(error.message, locale);
    if (error instanceof TypeError) return translate('网络连接失败，请检查网络后重试。', locale);
    return translate(error instanceof Error ? error.message : '操作未完成，请稍后重试。', locale);
}
