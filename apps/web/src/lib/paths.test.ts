import { afterEach, describe, expect, it, vi } from 'vitest';
import { appPath, validateBasePath } from './paths';

afterEach(() => vi.unstubAllEnvs());

describe('application base path', () => {
    it('accepts the default root deployment and a single safe segment', () => {
        expect(validateBasePath(undefined)).toBe('');
        expect(validateBasePath('')).toBe('');
        expect(validateBasePath('/x-pulse')).toBe('/x-pulse');
        expect(validateBasePath('/app_2')).toBe('/app_2');
    });

    it.each(['/', '/x-pulse/', '/x/pulse', '//x-pulse', 'x-pulse', '/..', '/x?y', '/x#y', '/x%20pulse', ' /x'])('rejects an invalid deployment prefix %s', value => {
        expect(() => validateBasePath(value)).toThrow('NEXT_PUBLIC_BASE_PATH');
    });

    it('keeps native browser URLs at the root by default', () => {
        vi.stubEnv('NEXT_PUBLIC_BASE_PATH', undefined);
        expect(appPath('/login')).toBe('/login');
        expect(appPath('/api/backend/v1/media/example/content')).toBe('/api/backend/v1/media/example/content');
    });

    it('prefixes API and media paths while preserving query strings and fragments', () => {
        vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/x-pulse');
        expect(appPath('/api/backend/v1/auth/session')).toBe('/x-pulse/api/backend/v1/auth/session');
        expect(appPath('/api/backend/v1/media/example/content')).toBe('/x-pulse/api/backend/v1/media/example/content');
        expect(appPath('/search?q=AI%20OR%20robots#results')).toBe('/x-pulse/search?q=AI%20OR%20robots#results');
        expect(appPath('/')).toBe('/x-pulse/');
    });

    it.each(['https://other.invalid/login', '//other.invalid/login', 'login', '/nested/../login', '/%2e%2e/login', '/nested\\login'])('rejects paths that can leave or normalize outside the application %s', path => {
        vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/x-pulse');
        expect(() => appPath(path)).toThrow();
    });

    it('rejects an already prefixed URL rather than silently duplicating the prefix', () => {
        vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/x-pulse');
        expect(() => appPath('/x-pulse/login')).toThrow('without the basePath');
    });
});
