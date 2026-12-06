export function validateBasePath(value: string | undefined): string {
    const basePath = value ?? '';
    if (basePath !== '' && !/^\/[A-Za-z0-9_-]+$/.test(basePath))
        throw new Error('NEXT_PUBLIC_BASE_PATH must be empty or a single /segment without a trailing slash.');
    return basePath;
}

/** Prefix browser-native URLs. Next Link, router and redirect already handle basePath. */
export function appPath(path: string): string {
    const basePath = validateBasePath(process.env.NEXT_PUBLIC_BASE_PATH);
    const pathname = path.split(/[?#]/, 1)[0];
    const resolved = new URL(path, 'https://xpulse.invalid');
    if (!path.startsWith('/') || path.startsWith('//') || resolved.origin !== 'https://xpulse.invalid' || resolved.pathname !== pathname)
        throw new Error('appPath requires an absolute application path without traversal or an external origin.');
    if (basePath && (pathname === basePath || pathname.startsWith(`${basePath}/`)))
        throw new Error('appPath requires a path without the basePath prefix.');
    return `${basePath}${path}`;
}
