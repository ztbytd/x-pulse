import type { NextConfig } from 'next';
import { config as dotenv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { validateBasePath } from './src/lib/paths';

dotenv({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

const config: NextConfig = {
  basePath: validateBasePath(process.env.NEXT_PUBLIC_BASE_PATH),
  poweredByHeader: false,
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ] }];
  },
};
export default config;
