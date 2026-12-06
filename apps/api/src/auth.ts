import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { compare } from 'bcryptjs';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { DomainError, type CacheStore, type Mode } from '@x-pulse/core';
import { z } from 'zod';

export const SESSION_COOKIE = 'xpulse_session';
export const SESSION_TTL_SECONDS = 12 * 60 * 60;
export const X_OAUTH_CALLBACK_PATH = '/api/v1/oauth/x/callback';
const LOGIN_WINDOW_SECONDS = 15 * 60;
const MAX_LOGIN_FAILURES = 5;
const issuer = 'x-pulse';
const audience = 'x-pulse-web';

export interface AuthConfig {
  username: string;
  passwordHash: string;
  sessionSecret: string;
  secureCookies: boolean;
  cookiePath?: string;
  allowedOrigins: string[];
  demoAvailable: boolean;
}

const loginBody = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(256).refine(value => Buffer.byteLength(value, 'utf8') <= 72),
}).strict();
const claimsSchema = z.object({
  sub: z.string(), jti: z.string().uuid(), mode: z.enum(['mock', 'live']),
  exp: z.number().int(), iat: z.number().int(), iss: z.literal(issuer), aud: z.literal(audience),
});
type Claims = z.infer<typeof claimsSchema>;
type AttemptWindow = { failures: number; startedAt: number };

function sameSecret(left: string, right: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(left), digest(right));
}

export function registerAuth(app: FastifyInstance, options: {
  config?: AuthConfig;
  cache: CacheStore;
  mode: Mode;
  adminToken?: string;
}) {
  const { config, cache, mode } = options;
  const hasBearer = (request: FastifyRequest): boolean => {
    const header = request.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer ([^\s]+)$/.exec(header) : null;
    return Boolean(options.adminToken && match && sameSecret(match[1]!, options.adminToken));
  };
  const mutation = (request: FastifyRequest) => !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
  const allowedOrigins = new Set(config?.allowedOrigins ?? []);
  const checkOrigin = (request: FastifyRequest) => {
    const origin = request.headers.origin;
    const fetchSite = request.headers['sec-fetch-site'];
    if (typeof origin !== 'string' || !allowedOrigins.has(origin) || fetchSite === 'cross-site') {
      throw new DomainError('INVALID_ORIGIN', 403, '请求来源不受信任，请从工作台页面重试');
    }
  };
  const checkCookieRequest = (request: FastifyRequest) => {
    const origin = request.headers.origin;
    const fetchSite = request.headers['sec-fetch-site'];
    if (fetchSite === 'cross-site'
      || (typeof origin === 'string' && !allowedOrigins.has(origin))
      || (fetchSite === 'same-site' && (typeof origin !== 'string' || !allowedOrigins.has(origin)))) {
      throw new DomainError('INVALID_ORIGIN', 403, '请求来源不受信任，请从工作台页面重试');
    }
    if (mutation(request)) checkOrigin(request);
  };
  const keyPrefix = `auth:${createHash('sha256').update(config?.sessionSecret ?? '').digest('hex').slice(0, 24)}`;
  let readSession: (request: FastifyRequest) => Promise<Claims | null> = async () => null;
  const sessionBody = (claims: Claims | null) => ({
    authenticated: Boolean(claims), user: claims ? { username: claims.sub } : null,
    mode, demoAvailable: config?.demoAvailable ?? false,
  });

  if (config) {
    const cookiePath = config.cookiePath ?? '/';
    app.register(cookie);
    app.register(jwt, {
      secret: config.sessionSecret,
      sign: { algorithm: 'HS256' },
      verify: { algorithms: ['HS256'], allowedIss: issuer, allowedAud: audience },
    });
    readSession = async (request: FastifyRequest): Promise<Claims | null> => {
      const encoded = app.parseCookie(request.headers.cookie ?? '')[SESSION_COOKIE];
      if (!encoded) return null;
      let claims: Claims;
      try {
        const result = claimsSchema.safeParse(app.jwt.verify(encoded));
        if (!result.success || result.data.sub !== config.username || result.data.mode !== mode) return null;
        claims = result.data;
      } catch { return null; }
      try {
        if (await cache.get<boolean>(`${keyPrefix}:revoked:${claims.jti}`)) return null;
      } catch { throw new DomainError('AUTH_UNAVAILABLE', 503, '登录会话暂时不可用，请稍后重试'); }
      return claims;
    };

    app.post('/api/v1/auth/login', async (request, reply) => {
      checkOrigin(request);
      const parsed = loginBody.safeParse(request.body);
      const identity = createHash('sha256').update(request.ip).digest('hex');
      const attemptsKey = `${keyPrefix}:attempts:${identity}`;
      const accepted = await cache.withLock(attemptsKey, async () => {
        const now = Date.now();
        const stored = await cache.get<AttemptWindow>(attemptsKey);
        const attempt = stored && now - stored.startedAt < LOGIN_WINDOW_SECONDS * 1000 ? stored : { failures: 0, startedAt: now };
        if (attempt.failures >= MAX_LOGIN_FAILURES) {
          reply.header('Retry-After', Math.max(1, Math.ceil(LOGIN_WINDOW_SECONDS - (now - attempt.startedAt) / 1000)));
          throw new DomainError('LOGIN_RATE_LIMITED', 429, '登录尝试过多，请稍后重试');
        }
        // Perform the same password comparison for an unknown username.
        const passwordMatches = await compare(parsed.success ? parsed.data.password : 'invalid-login-input', config.passwordHash);
        const valid = parsed.success && sameSecret(parsed.data.username, config.username) && passwordMatches;
        await cache.set(attemptsKey, valid ? { failures: 0, startedAt: now } : { ...attempt, failures: attempt.failures + 1 }, LOGIN_WINDOW_SECONDS);
        return valid;
      });
      if (!accepted) throw new DomainError('INVALID_CREDENTIALS', 401, '用户名或密码不正确');
      const encoded = app.jwt.sign({ sub: config.username, jti: randomUUID(), mode, iss: issuer, aud: audience }, { expiresIn: SESSION_TTL_SECONDS });
      reply.setCookie(SESSION_COOKIE, encoded, { path: cookiePath, maxAge: SESSION_TTL_SECONDS, httpOnly: true, sameSite: 'lax', secure: config.secureCookies });
      return sessionBody(claimsSchema.parse(app.jwt.verify(encoded)));
    });
    app.get('/api/v1/auth/session', async request => {
      const session = await readSession(request);
      if (session) checkCookieRequest(request);
      return sessionBody(session);
    });
    app.post('/api/v1/auth/logout', async (request, reply) => {
      checkOrigin(request);
      const session = await readSession(request);
      if (session) await cache.set(`${keyPrefix}:revoked:${session.jti}`, true, Math.max(1, session.exp - Math.floor(Date.now() / 1000)));
      reply.clearCookie(SESSION_COOKIE, { path: cookiePath, httpOnly: true, sameSite: 'lax', secure: config.secureCookies });
      return sessionBody(null);
    });
  } else {
    app.get('/api/v1/auth/session', async () => sessionBody(null));
    app.post('/api/v1/auth/login', async () => { throw new DomainError('BROWSER_LOGIN_DISABLED', 503, '浏览器登录尚未配置'); });
    app.post('/api/v1/auth/logout', async () => { throw new DomainError('BROWSER_LOGIN_DISABLED', 503, '浏览器登录尚未配置'); });
  }

  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    const path = request.url.split('?')[0];
    if (['/api/v1/auth/session', '/api/v1/auth/login', '/api/v1/auth/logout'].includes(path!)) return;
    const oauthCallback = path === X_OAUTH_CALLBACK_PATH && request.method === 'GET';
    if (hasBearer(request) && !oauthCallback) return;
    if (!config && !options.adminToken) return;
    const claims = config ? await readSession(request) : null;
    if (!claims) {
      reply.header('WWW-Authenticate', 'Bearer');
      throw new DomainError('UNAUTHORIZED', 401, '需要有效的管理员登录会话');
    }
    // X redirects with a top-level GET and a SameSite=Lax session cookie. Only
    // this exact handler may accept cross-site navigation; state + PKCE and the
    // verified session binding are checked before a token exchange.
    if (!oauthCallback) checkCookieRequest(request);
  });

  return {
    async browserBinding(request: FastifyRequest, allowCallback = false): Promise<string> {
      if (!config || !await readSession(request)) throw new DomainError('UNAUTHORIZED', 401, '请登录工作台后重新连接 X。');
      const isCallback = allowCallback && request.method === 'GET' && request.url.split('?')[0] === X_OAUTH_CALLBACK_PATH;
      if (!isCallback) checkCookieRequest(request);
      const encoded = app.parseCookie(request.headers.cookie ?? '')[SESSION_COOKIE];
      if (!encoded) throw new DomainError('UNAUTHORIZED', 401, '请登录工作台后重新连接 X。');
      return createHash('sha256').update(encoded).digest('hex');
    },
  };
}
