import { z } from 'zod';

const flag = z.enum(['true', 'false']).transform(value => value === 'true');
const micros = z.coerce.number().int().min(1).max(1_000_000_000);
const envSchema = z.object({
  MOCK_MODE: flag.default(true),
  STORAGE_MODE: z.enum(['memory', 'persistent']).default('memory'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  ADMIN_TOKEN: z.string().min(32).max(512).regex(/^\S+$/).optional(),
  CACHE_TTL_SECONDS: z.coerce.number().int().min(30).max(86400).default(900),
  MONTHLY_BUDGET_USD: z.string().regex(/^\d{1,6}(\.\d{1,6})?$/).default('10'),
  DATABASE_URL: z.string().default('postgresql://xpulse:xpulse_dev@127.0.0.1:15432/xpulse?schema=public'),
  REDIS_URL: z.string().default('redis://127.0.0.1:16379'),
  TWITTERAPI_IO_KEY: z.string().trim().min(1).optional(),
  READ_PAGE_COST_MICROS: micros.optional(),
  TRENDS_REQUEST_COST_MICROS: micros.optional(),
  X_TEXT_COST_MICROS: micros.optional(),
  X_URL_COST_MICROS: micros.optional(),
  X_APP_KEY: z.string().trim().min(1).optional(),
  X_APP_SECRET: z.string().trim().min(1).optional(),
  X_ACCESS_TOKEN: z.string().trim().min(1).optional(),
  X_ACCESS_SECRET: z.string().trim().min(1).optional(),
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const clean = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const parsed = envSchema.safeParse(clean);
  if (!parsed.success) throw new Error(`环境变量格式无效：${parsed.error.issues.map(issue => issue.path.join('.')).join(', ')}`);
  const config = parsed.data;
  const loopback = ['127.0.0.1', '::1', 'localhost'].includes(config.HOST);
  if ((!config.MOCK_MODE || !loopback) && !config.ADMIN_TOKEN) throw new Error('真实模式或非本地监听需要至少32字符的 ADMIN_TOKEN。');
  if (!config.MOCK_MODE) {
    if (config.STORAGE_MODE !== 'persistent') throw new Error('真实模式需要 STORAGE_MODE=persistent。');
    const required = ['TWITTERAPI_IO_KEY', 'READ_PAGE_COST_MICROS', 'TRENDS_REQUEST_COST_MICROS', 'X_TEXT_COST_MICROS', 'X_URL_COST_MICROS', 'X_APP_KEY', 'X_APP_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_SECRET'] as const;
    if (required.some(key => !config[key])) throw new Error(`真实模式需要配置：${required.join(', ')}。`);
  }
  const [whole = '0', fraction = ''] = config.MONTHLY_BUDGET_USD.split('.');
  return { ...config, monthlyLimitMicros: Number(whole) * 1_000_000 + Number(fraction.padEnd(6, '0')) };
}

export type Config = ReturnType<typeof loadConfig>;
