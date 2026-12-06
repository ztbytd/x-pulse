import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { CredentialCipher, DomainError, type CacheStore, type SecretStore } from '@x-pulse/core';

export const X_OAUTH2_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'offline.access', 'media.write'] as const;
const KEY = 'x_oauth2';
const LOCK = 'x-oauth2:credentials';
const STATE_TTL_SECONDS = 600;
// A publication pins one token for up to four uploads, four ALT updates and a main/reply pair.
const PUBLICATION_TOKEN_MARGIN_MS = 180_000;
const tokenValue = z.string().min(8).max(8192).regex(/^\S+$/);
const clientSchema = z.object({ clientId: z.string().min(8).max(512).regex(/^[^\s*•●]+$/), clientSecret: tokenValue.regex(/^[^*•●]+$/) }).strict();
const tokenSchema = z.object({
  accessToken: tokenValue, refreshToken: tokenValue,
  expiresAt: z.number().int().positive().safe(), scope: z.array(z.string().min(1)).max(100),
}).strict();
const clientRecordSchema = z.object({
  version: z.literal(1), generation: z.string().uuid(),
  clientId: clientSchema.shape.clientId, clientSecret: clientSchema.shape.clientSecret,
  tokens: tokenSchema.optional(), reauthorizationRequired: z.boolean().optional(),
}).strict();
const recordSchema = z.union([clientRecordSchema, z.object({ version: z.literal(1), disabled: z.literal(true) }).strict()]);
type ClientRecord = z.infer<typeof clientRecordSchema>;
type StoredRecord = z.infer<typeof recordSchema>;
const pendingSchema = z.object({
  binding: z.string().min(1).max(1024), generation: z.string().uuid(), verifier: z.string().min(43).max(128),
  redirectUri: z.string(), expiresAt: z.number().int().positive().safe(),
}).strict();

export interface XOAuth2Status {
  available: boolean;
  clientConfigured: boolean;
  authorized: boolean;
  redirectUri: string | null;
  scopes: string[];
  expiresAt: string | null;
  reauthorizationRequired: boolean;
  errorCode?: string;
}
export interface XOAuth2Options {
  store: SecretStore;
  cache: CacheStore;
  masterKey?: string;
  redirectUri?: string;
  fetcher?: typeof fetch;
  now?: () => Date;
}

function validRedirect(input: string | undefined): string | null {
  if (!input) return null;
  try {
    const url = new URL(input);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || !(url.protocol === 'https:' || (url.protocol === 'http:' && loopback))) return null;
    return url.toString();
  } catch { return null; }
}
function equalSecret(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}
function tokenFailure(): DomainError { return new DomainError('OAUTH2_TOKEN_FAILED', 502, 'X 授权服务暂时不可用，请重新发起授权或稍后重试。'); }
function stateFailure(): DomainError { return new DomainError('OAUTH2_STATE_INVALID', 400, '授权请求已失效，请从设置页面重新发起授权。'); }
function formEncode(value: string): string { return new URLSearchParams({ value }).toString().slice('value='.length); }

/** X user authorization; app secrets, rotating tokens and pending PKCE verifiers are encrypted. */
export class XOAuth2Service {
  private readonly cipher: CredentialCipher | null;
  private readonly redirectUri: string | null;
  private readonly fetcher: typeof fetch;
  private readonly now: () => Date;
  constructor(private readonly options: XOAuth2Options) {
    this.cipher = options.masterKey ? new CredentialCipher(options.masterKey) : null;
    this.redirectUri = validRedirect(options.redirectUri);
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? (() => new Date());
  }
  private requireAvailable(): void {
    if (!this.cipher) throw new DomainError('MASTER_KEY_REQUIRED', 503, '服务端需要配置 MASTER_KEY 才能保存授权信息。');
    if (!this.redirectUri) throw new DomainError('OAUTH2_REDIRECT_REQUIRED', 503, '服务端尚未配置有效的 X OAuth 2.0 回调地址。');
  }
  private async read(): Promise<StoredRecord | null> {
    const raw = await this.options.store.get(KEY);
    if (raw === null) return null;
    if (!this.cipher) throw new DomainError('MASTER_KEY_REQUIRED', 503, '读取 X 授权信息需要部署主密钥。');
    try { return recordSchema.parse(JSON.parse(this.cipher.decrypt(KEY, 'payload', raw))); }
    catch { throw new DomainError('CREDENTIAL_DECRYPT_FAILED', 503, 'X 授权信息无法解密，请检查主密钥或重新保存应用凭据。'); }
  }
  private async write(record: StoredRecord): Promise<void> {
    if (!this.cipher) throw new DomainError('MASTER_KEY_REQUIRED', 503, '服务端需要配置 MASTER_KEY。');
    await this.options.store.set(KEY, this.cipher.encrypt(KEY, 'payload', JSON.stringify(record)));
  }
  private async requireClient(): Promise<ClientRecord> {
    this.requireAvailable();
    const record = await this.read();
    if (!record || 'disabled' in record) throw new DomainError('OAUTH2_NOT_CONFIGURED', 422, '请先保存 X OAuth 2.0 Client ID 和 Client Secret。');
    return record;
  }
  async hasClient(): Promise<boolean> {
    // A saved tombstone or malformed record must not silently reactivate OAuth 1.0a credentials.
    return (await this.options.store.get(KEY)) !== null;
  }
  async status(): Promise<XOAuth2Status> {
    const status: XOAuth2Status = {
      available: Boolean(this.cipher && this.redirectUri), clientConfigured: false, authorized: false,
      redirectUri: this.redirectUri, scopes: [...X_OAUTH2_SCOPES], expiresAt: null, reauthorizationRequired: false,
    };
    try {
      const record = await this.read();
      if (record && !('disabled' in record)) {
        status.clientConfigured = true;
        status.authorized = Boolean(record.tokens);
        status.expiresAt = record.tokens ? new Date(record.tokens.expiresAt).toISOString() : null;
        status.reauthorizationRequired = record.reauthorizationRequired ?? false;
      }
    } catch (error) {
      status.errorCode = error instanceof DomainError ? error.code : 'CREDENTIAL_DECRYPT_FAILED';
    }
    if (!this.cipher) status.errorCode = 'MASTER_KEY_REQUIRED';
    else if (!this.redirectUri) status.errorCode ??= 'OAUTH2_REDIRECT_REQUIRED';
    return status;
  }
  async saveClient(input: { clientId: string; clientSecret: string }): Promise<XOAuth2Status> {
    this.requireAvailable();
    const parsed = clientSchema.safeParse(input);
    if (!parsed.success) throw new DomainError('INVALID_CREDENTIALS_INPUT', 422, '请填写完整的 Client ID 和 Client Secret，不要提交空白或掩码。');
    await this.options.cache.withLock(LOCK, async () => {
      let current: StoredRecord | null = null;
      try { current = await this.read(); } catch { /* A new explicit save repairs an unreadable old record. */ }
      if (current && !('disabled' in current) && equalSecret(current.clientId, parsed.data.clientId) && equalSecret(current.clientSecret, parsed.data.clientSecret)) return;
      await this.write({ version: 1, generation: randomUUID(), ...parsed.data });
    });
    return this.status();
  }
  async clear(): Promise<XOAuth2Status> {
    if (!this.cipher) throw new DomainError('MASTER_KEY_REQUIRED', 503, '清除授权信息需要部署主密钥。');
    await this.options.cache.withLock(LOCK, () => this.write({ version: 1, disabled: true }));
    return this.status();
  }
  async start(binding: string): Promise<{ authorizationUrl: string }> {
    if (!binding || binding.length > 1024) throw stateFailure();
    return this.options.cache.withLock(LOCK, async () => {
      const client = await this.requireClient();
      const state = randomBytes(32).toString('base64url');
      const verifier = randomBytes(48).toString('base64url');
      const pending = { binding, generation: client.generation, verifier, redirectUri: this.redirectUri!, expiresAt: this.now().getTime() + STATE_TTL_SECONDS * 1000 };
      await this.options.cache.set(this.stateKey(state), this.cipher!.encrypt(KEY, 'pending', JSON.stringify(pending)), STATE_TTL_SECONDS);
      const url = new URL('https://x.com/i/oauth2/authorize');
      url.search = new URLSearchParams({ response_type: 'code', client_id: client.clientId, redirect_uri: this.redirectUri!, scope: X_OAUTH2_SCOPES.join(' '), state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }).toString();
      return { authorizationUrl: url.toString() };
    });
  }
  private stateKey(state: string): string { return `x-oauth2:state:${createHash('sha256').update(state).digest('hex')}`; }
  async complete(input: { state: string; code?: string; error?: string; binding: string }): Promise<void> {
    this.requireAvailable();
    if (!/^[A-Za-z0-9_-]{43}$/.test(input.state) || !input.binding || input.binding.length > 1024) throw stateFailure();
    await this.options.cache.withLock(this.stateKey(input.state), async () => {
      const key = this.stateKey(input.state);
      const raw = await this.options.cache.get<unknown>(key);
      let pending: z.infer<typeof pendingSchema>;
      try {
        if (typeof raw !== 'string') throw stateFailure();
        pending = pendingSchema.parse(JSON.parse(this.cipher!.decrypt(KEY, 'pending', raw)));
      } catch { throw stateFailure(); }
      if (!equalSecret(pending.binding, input.binding) || pending.expiresAt <= this.now().getTime() || pending.redirectUri !== this.redirectUri) throw stateFailure();
      // Consume before the exchange. A timeout leaves the authorization outcome uncertain and must not replay the code.
      await this.options.cache.set(key, { consumed: true }, STATE_TTL_SECONDS);
      if (input.error) throw new DomainError('OAUTH2_DENIED', 400, 'X 授权已取消，可在设置页面重新连接。');
      if (!input.code || input.code.length > 8192 || /\s/.test(input.code)) throw stateFailure();
      await this.options.cache.withLock(LOCK, async () => {
        const client = await this.requireClient();
        if (client.generation !== pending.generation) throw stateFailure();
        const tokens = await this.exchange(client, new URLSearchParams({ grant_type: 'authorization_code', code: input.code!, redirect_uri: this.redirectUri!, code_verifier: pending.verifier, client_id: client.clientId }));
        await this.write({ ...client, tokens, reauthorizationRequired: false });
      });
    });
  }
  private async exchange(client: ClientRecord, body: URLSearchParams, previous?: z.infer<typeof tokenSchema>): Promise<z.infer<typeof tokenSchema>> {
    let response: Response;
    let raw: unknown;
    try {
      response = await this.fetcher('https://api.x.com/2/oauth2/token', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Basic ${Buffer.from(`${formEncode(client.clientId)}:${formEncode(client.clientSecret)}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      raw = await response.json();
    } catch { throw tokenFailure(); }
    if (!response.ok) {
      if (previous && raw && typeof raw === 'object' && 'error' in raw && raw.error === 'invalid_grant') {
        const { tokens: _tokens, ...withoutTokens } = client;
        await this.write({ ...withoutTokens, reauthorizationRequired: true });
        throw new DomainError('OAUTH2_REAUTHORIZE_REQUIRED', 422, 'X 授权已失效，请在设置页面重新连接账号。');
      }
      throw tokenFailure();
    }
    const parsed = z.object({ access_token: tokenValue, refresh_token: tokenValue.optional(), token_type: z.string().regex(/^Bearer$/i), expires_in: z.number().int().min(1).max(31_536_000), scope: z.string().max(4096).optional() }).safeParse(raw);
    if (!parsed.success) throw tokenFailure();
    const value = parsed.data;
    const scope = value.scope === undefined && previous ? previous.scope : [...new Set((value.scope ?? '').split(/\s+/).filter(Boolean))];
    if (X_OAUTH2_SCOPES.some(required => !scope.includes(required))) {
      if (previous) {
        const { tokens: _tokens, ...withoutTokens } = client;
        await this.write({ ...withoutTokens, reauthorizationRequired: true });
      }
      throw new DomainError('OAUTH2_SCOPE_MISSING', 422, 'X 授权缺少发布、媒体或离线访问权限，请重新连接并同意所需权限。');
    }
    const refreshToken = value.refresh_token ?? previous?.refreshToken;
    if (!refreshToken) throw tokenFailure();
    return { accessToken: value.access_token, refreshToken, expiresAt: this.now().getTime() + value.expires_in * 1000, scope };
  }
  async accessToken(): Promise<string> {
    return this.options.cache.withLock(LOCK, async () => {
      const client = await this.requireClient();
      if (!client.tokens) throw new DomainError('OAUTH2_REAUTHORIZE_REQUIRED', 422, '请在设置页面连接 X 账号，完成 OAuth 2.0 授权。');
      if (client.tokens.expiresAt - this.now().getTime() > PUBLICATION_TOKEN_MARGIN_MS) return client.tokens.accessToken;
      const tokens = await this.exchange(client, new URLSearchParams({ grant_type: 'refresh_token', refresh_token: client.tokens.refreshToken, client_id: client.clientId }), client.tokens);
      await this.write({ ...client, tokens, reauthorizationRequired: false });
      return tokens.accessToken;
    });
  }
}
