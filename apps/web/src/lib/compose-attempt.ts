export interface Attempt {
    key: string;
    fingerprint: string;
    status?: string;
}
const storageKey = (namespace: string) => `xpulse-publish-attempt:${namespace}`;
export function fingerprint(content: string, allowUrl: boolean, splitUrlToReply: boolean, mode: string, media: {
    id: string;
    version: number;
    alt?: string;
}[] = [], scheduledAt?: string) { return JSON.stringify({ content: content.trim(), allowUrl, splitUrlToReply, mode, ...(media.length ? { media: media.map(asset => ({ id: asset.id, version: asset.version, alt: asset.alt ?? '' })) } : {}), ...(scheduledAt ? { scheduledAt } : {}) }); }
export function readAttempt(namespace: string): Attempt | null {
    try {
        const raw = localStorage.getItem(storageKey(namespace));
        if (!raw)
            return null;
        const value = JSON.parse(raw) as Attempt;
        return typeof value.key === 'string' && typeof value.fingerprint === 'string' ? value : null;
    }
    catch {
        return null;
    }
}
export function getAttempt(value: string, namespace: string): Attempt {
    const existing = readAttempt(namespace);
    if (existing?.fingerprint === value)
        return existing;
    const attempt = { key: `web-${crypto.randomUUID()}`, fingerprint: value };
    localStorage.setItem(storageKey(namespace), JSON.stringify(attempt));
    return attempt;
}
export function markAttempt(attempt: Attempt, status: string, namespace: string) { localStorage.setItem(storageKey(namespace), JSON.stringify({ ...attempt, status })); }
