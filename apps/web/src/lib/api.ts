import { appPath } from './paths';

export class ApiError extends Error {
    constructor(public readonly status: number, public readonly code: string, message: string) { super(message); this.name = 'ApiError'; }
}
const messages: Record<string, string> = { BUDGET_EXCEEDED: '本月可用预算不足，请查看费用与配额。', RATE_LIMITED: '刷新过于频繁，请稍后重试。', UNAUTHORIZED: '登录已失效，请重新登录。', IDEMPOTENCY_CONFLICT: '此发布请求已被使用，请核对发布记录。', UPSTREAM_UNAVAILABLE: '数据服务暂时不可用，请稍后重试。', KEYWORD_EXISTS: '该关键词和语言已在监控列表中。', URL_CONFIRMATION_REQUIRED: '正文含链接，请选择链接发布方式。', X_CREDITS_DEPLETED: 'X API 余额不足，请在 X 开发者控制台补充额度后重试。' };
export function errorCodeMessage(code: string | null | undefined): string | null { return code ? messages[code] ?? null : null; }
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
        throw new ApiError(response.status, code, errorCodeMessage(code) ?? error?.message ?? '操作未完成，请稍后重试。');
    }
    return data as T;
}
export function post<T>(path: string, body: unknown) { return api<T>(path, { method: 'POST', body: JSON.stringify(body) }); }
export function errorMessage(error: unknown) { return error instanceof Error ? error.message : '操作未完成，请稍后重试。'; }
