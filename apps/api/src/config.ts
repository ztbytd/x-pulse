import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { hashSync } from 'bcryptjs';
import type { AuthConfig } from './auth.js';

const flag = z.enum(['true', 'false']).transform(value => value === 'true');
const micros = z.coerce.number().int().min(1).max(1_000_000_000);
const optionalOperationMicros = z.coerce.number().int().min(0).max(1_000_000_000);
const envSchema = z.object({
  MOCK_MODE: flag.default(true),
  STORAGE_MODE: z.enum(['memory', 'persistent']).default('memory'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  ADMIN_TOKEN: z.string().min(32).max(512).regex(/^\S+$/).optional(),
  ADMIN_USERNAME: z.string().trim().min(1).max(64).optional(),
  ADMIN_PASSWORD_HASH: z.string().regex(/^\$2[aby]\$(?:1[0-6])\$[./A-Za-z0-9]{53}$/).optional(),
  SESSION_SECRET: z.string().min(32).optional(),
  COOKIE_SECURE: flag.optional(),
  LOCAL_LIVE_HTTP: flag.default(false),
  COOKIE_PATH: z.string().max(1024).refine(value => value === '/' || /^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(value)).default('/'),
  ALLOWED_WEB_ORIGINS: z.string().optional(),
  CACHE_TTL_SECONDS: z.coerce.number().int().min(30).max(86400).default(900),
  DEFAULT_WOEID: z.coerce.number().int().positive().max(2_147_483_647).default(1),
  MONTHLY_BUDGET_USD: z.string().regex(/^\d{1,6}(\.\d{1,6})?$/).default('10'),
  DATABASE_URL: z.string().default('postgresql://xpulse:xpulse_dev@127.0.0.1:15432/xpulse?schema=public'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  REDIS_URL: z.string().default('redis://127.0.0.1:16379'),
  UPLOAD_DIR: z.string().min(1).optional(),
  TWITTERAPI_IO_KEY: z.string().trim().min(1).optional(),
  READ_PAGE_COST_MICROS: micros.optional(),
  TRENDS_REQUEST_COST_MICROS: micros.optional(),
  X_TEXT_COST_MICROS: micros.optional(),
  X_URL_COST_MICROS: micros.optional(),
  X_MEDIA_UPLOAD_COST_MICROS: optionalOperationMicros.optional(),
  X_MEDIA_METADATA_COST_MICROS: optionalOperationMicros.optional(),
  READ_CONNECTION_COST_MICROS: micros.optional(),
  X_CONNECTION_COST_MICROS: micros.optional(),
  MASTER_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
  X_APP_KEY: z.string().trim().min(1).optional(),
  X_APP_SECRET: z.string().trim().min(1).optional(),
  X_ACCESS_TOKEN: z.string().trim().min(1).optional(),
  X_ACCESS_SECRET: z.string().trim().min(1).optional(),
  X_OAUTH2_REDIRECT_URI: z.string().max(2048).refine(value => {
    try {
      const url = new URL(value);
      const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      return (url.protocol === 'https:' || localHttp) && !url.username && !url.password && !url.search && !url.hash
        && value === url.href && /^\/(?:[A-Za-z0-9_-]+\/)*oauth\/x\/callback$/.test(url.pathname);
    } catch { return false; }
  }).optional(),
});

let demoPasswordHash: string | undefined;

function parseOrigins(input: string): string[] {
  const origins = input.split(',').map(value => value.trim()).filter(Boolean);
  if (!origins.length) throw new Error('ALLOWED_WEB_ORIGINS 不能为空。');
  return [...new Set(origins.map(value => {
    let parsed: URL;
    try { parsed = new URL(value); } catch { throw new Error('ALLOWED_WEB_ORIGINS 必须是明确的 http/https 来源。'); }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error('ALLOWED_WEB_ORIGINS 必须是明确的 http/https 来源。');
    return parsed.origin;
  }))];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const clean = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const parsed = envSchema.safeParse(clean);
  if (!parsed.success) throw new Error(`环境变量格式无效：${parsed.error.issues.map(issue => issue.path.join('.')).join(', ')}`);
  const config = parsed.data;
  const loopback = ['127.0.0.1', '::1', 'localhost'].includes(config.HOST);
  if ((!config.MOCK_MODE || !loopback) && !config.ADMIN_TOKEN) throw new Error('真实模式或非本地监听需要至少32字符的 ADMIN_TOKEN。');
  if (!config.MOCK_MODE) {
    if (config.STORAGE_MODE !== 'persistent') throw new Error('真实模式需要 STORAGE_MODE=persistent。');
    const required = ['READ_PAGE_COST_MICROS', 'TRENDS_REQUEST_COST_MICROS', 'X_TEXT_COST_MICROS', 'X_URL_COST_MICROS', 'X_MEDIA_UPLOAD_COST_MICROS', 'X_MEDIA_METADATA_COST_MICROS'] as const;
    if (required.some(key => config[key] === undefined)) throw new Error(`真实模式需要配置明确费率：${required.join(', ')}。`);
  }
  const requiresConfiguredLogin = !loopback || !config.MOCK_MODE;
  const hasConfiguredLogin = Boolean(config.ADMIN_USERNAME || config.ADMIN_PASSWORD_HASH || config.SESSION_SECRET);
  if (requiresConfiguredLogin && (!config.ADMIN_USERNAME || !config.ADMIN_PASSWORD_HASH || !config.SESSION_SECRET || !config.ALLOWED_WEB_ORIGINS)) {
    throw new Error('真实模式或非本地监听需要配置 ADMIN_USERNAME、ADMIN_PASSWORD_HASH、SESSION_SECRET 和 ALLOWED_WEB_ORIGINS。');
  }
  if (hasConfiguredLogin && (!config.ADMIN_PASSWORD_HASH || !config.SESSION_SECRET)) throw new Error('ADMIN_PASSWORD_HASH 和 SESSION_SECRET 需要同时配置。');
  const allowedOrigins = parseOrigins(config.ALLOWED_WEB_ORIGINS ?? 'http://localhost:3000,http://127.0.0.1:3000');
  const onlyLoopbackOrigins = allowedOrigins.every(value => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(value).hostname));
  // Local OAuth callbacks may use HTTP, while remotely reachable workspaces
  // continue to require HTTPS. This opt-in never relaxes login or origin checks.
  if (config.LOCAL_LIVE_HTTP && (!loopback || !onlyLoopbackOrigins)) throw new Error('LOCAL_LIVE_HTTP 仅允许本机监听和明确的本机来源。');
  const localHttp = config.LOCAL_LIVE_HTTP && loopback && onlyLoopbackOrigins;
  const secureCookies = config.COOKIE_SECURE ?? (requiresConfiguredLogin && !localHttp);
  if (requiresConfiguredLogin && !localHttp && !secureCookies) throw new Error('真实模式或非本地监听需要 COOKIE_SECURE=true。');
  if (config.X_OAUTH2_REDIRECT_URI) {
    const redirect = new URL(config.X_OAUTH2_REDIRECT_URI);
    const expectedPath = `${config.COOKIE_PATH === '/' ? '' : config.COOKIE_PATH}/oauth/x/callback`;
    if (!allowedOrigins.includes(redirect.origin) || redirect.pathname !== expectedPath) {
      throw new Error('X_OAUTH2_REDIRECT_URI 必须使用允许的工作台来源及 COOKIE_PATH 下的 /oauth/x/callback。');
    }
  }
  if (requiresConfiguredLogin && !localHttp && allowedOrigins.some(value => new URL(value).protocol !== 'https:')) throw new Error('真实模式或非本地监听的 ALLOWED_WEB_ORIGINS 必须使用 HTTPS。');
  const auth: AuthConfig = {
    username: config.ADMIN_USERNAME ?? 'admin',
    passwordHash: config.ADMIN_PASSWORD_HASH ?? (demoPasswordHash ??= hashSync('xpulse-demo', 10)),
    sessionSecret: config.SESSION_SECRET ?? randomBytes(32).toString('hex'),
    secureCookies, cookiePath: config.COOKIE_PATH, allowedOrigins, demoAvailable: !hasConfiguredLogin && loopback && config.MOCK_MODE,
  };
  const [whole = '0', fraction = ''] = config.MONTHLY_BUDGET_USD.split('.');
  return { ...config, auth, monthlyLimitMicros: Number(whole) * 1_000_000 + Number(fraction.padEnd(6, '0')) };
}

export type Config = ReturnType<typeof loadConfig>;
