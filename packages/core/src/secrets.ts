import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { DomainError } from './errors.js';

export type CredentialProvider = 'twitterapi_io' | 'x_official';
export interface CredentialValues {
  twitterapi_io: { apiKey: string };
  x_official: { appKey: string; appSecret: string; accessToken: string; accessSecret: string };
}
export const credentialFields = {
  twitterapi_io: ['apiKey'],
  x_official: ['appKey', 'appSecret', 'accessToken', 'accessSecret'],
} as const;

/** Values are opaque encrypted records; implementations must not accept plaintext. */
export interface SecretStore {
  get(provider: CredentialProvider): Promise<string | null>;
  set(provider: CredentialProvider, encryptedRecord: string): Promise<void>;
}

export interface CredentialStatus {
  provider: CredentialProvider;
  configured: boolean;
  stored: boolean;
  source: 'none' | 'environment' | 'encrypted' | 'disabled';
  fields: Record<string, { configured: boolean; suffix: string | null }>;
  errorCode?: 'MASTER_KEY_REQUIRED' | 'CREDENTIAL_DECRYPT_FAILED';
}

type StoredRecord = { version: 1; disabled: true } | { version: 1; fields: Record<string, string> };

export function validateCredentials<P extends CredentialProvider>(provider: P, input: unknown): CredentialValues[P] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new DomainError('INVALID_CREDENTIALS_INPUT', 422, '请提交该服务的完整新凭据。');
  const values = input as Record<string, unknown>;
  const fields = credentialFields[provider];
  if (Object.keys(values).length !== fields.length || fields.some(field => {
    const value = values[field];
    return typeof value !== 'string' || value.length < 8 || value.length > 4096 || /\s|\*|•|●/.test(value);
  })) throw new DomainError('INVALID_CREDENTIALS_INPUT', 422, '请填写全部新密钥，不要提交掩码、空白或占位内容。');
  return structuredClone(values) as unknown as CredentialValues[P];
}

export class CredentialCipher {
  private readonly key: Buffer;
  constructor(masterKey: string) {
    if (!/^[a-fA-F0-9]{64}$/.test(masterKey)) throw new DomainError('INVALID_MASTER_KEY', 422, 'MASTER_KEY 需要为 64 位十六进制字符串。');
    this.key = Buffer.from(masterKey, 'hex');
  }
  encrypt(provider: CredentialProvider, field: string, value: string): string {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    cipher.setAAD(Buffer.from(`x-pulse:credential:v1:${provider}:${field}`, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return ['v1', nonce.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
  }
  decrypt(provider: CredentialProvider, field: string, envelope: string): string {
    try {
      const parts = envelope.split('.');
      if (parts.length !== 4 || parts[0] !== 'v1' || parts.slice(1).some(value => !/^[A-Za-z0-9_-]+$/.test(value))) throw new Error('Invalid envelope');
      const nonce = Buffer.from(parts[1]!, 'base64url');
      const tag = Buffer.from(parts[2]!, 'base64url');
      if (nonce.length !== 12 || tag.length !== 16) throw new Error('Invalid envelope');
      const decipher = createDecipheriv('aes-256-gcm', this.key, nonce);
      decipher.setAAD(Buffer.from(`x-pulse:credential:v1:${provider}:${field}`, 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(Buffer.from(parts[3]!, 'base64url')), decipher.final()]).toString('utf8');
    } catch { throw new DomainError('CREDENTIAL_DECRYPT_FAILED', 503, '保存的凭据无法解密，请检查部署主密钥或重新保存凭据。'); }
  }
}

export class CredentialVault {
  private readonly cipher: CredentialCipher | null;
  readonly masterKeyConfigured: boolean;
  private readonly fallback: Partial<{ [P in CredentialProvider]: Partial<CredentialValues[P]> }>;
  constructor(private readonly options: {
    store: SecretStore;
    masterKey?: string;
    fallback?: Partial<{ [P in CredentialProvider]: Partial<CredentialValues[P]> }>;
  }) {
    this.cipher = options.masterKey ? new CredentialCipher(options.masterKey) : null;
    this.masterKeyConfigured = Boolean(this.cipher);
    this.fallback = structuredClone(options.fallback ?? {});
  }
  private async stored(provider: CredentialProvider): Promise<StoredRecord | null> {
    const raw = await this.options.store.get(provider);
    if (raw === null) return null;
    try {
      const parsed = JSON.parse(raw) as StoredRecord;
      if (parsed.version !== 1 || (!('disabled' in parsed && parsed.disabled === true) && !('fields' in parsed && parsed.fields && typeof parsed.fields === 'object'))) throw new Error('Invalid record');
      return parsed;
    } catch { throw new DomainError('CREDENTIAL_DECRYPT_FAILED', 503, '保存的凭据记录无效，请重新保存。'); }
  }
  async get<P extends CredentialProvider>(provider: P): Promise<CredentialValues[P] | null> {
    const stored = await this.stored(provider);
    if (stored && 'disabled' in stored) return null;
    if (stored) {
      if (!this.cipher) throw new DomainError('MASTER_KEY_REQUIRED', 503, '读取保存的凭据需要配置 MASTER_KEY。');
      const values: Record<string, string> = {};
      for (const field of credentialFields[provider]) {
        const encrypted = stored.fields[field];
        if (typeof encrypted !== 'string') throw new DomainError('CREDENTIAL_DECRYPT_FAILED', 503, '保存的凭据字段不完整，请重新保存。');
        values[field] = this.cipher.decrypt(provider, field, encrypted);
      }
      return validateCredentials(provider, values);
    }
    const fallback = this.fallback[provider];
    if (!fallback || credentialFields[provider].some(field => !String((fallback as Record<string, unknown>)[field] ?? '').trim())) return null;
    return structuredClone(fallback) as CredentialValues[P];
  }
  async require<P extends CredentialProvider>(provider: P): Promise<CredentialValues[P]> {
    const value = await this.get(provider);
    if (!value) throw new DomainError('CREDENTIALS_UNAVAILABLE', 503, '该服务尚未配置完整凭据，请在系统设置中保存。');
    return value;
  }
  async save<P extends CredentialProvider>(provider: P, input: unknown): Promise<CredentialStatus> {
    if (!this.cipher) throw new DomainError('MASTER_KEY_REQUIRED', 503, '保存凭据需要先在服务端配置 MASTER_KEY。');
    const values = validateCredentials(provider, input);
    const fields: Record<string, string> = {};
    for (const field of credentialFields[provider]) fields[field] = this.cipher.encrypt(provider, field, (values as unknown as Record<string, string>)[field]!);
    await this.options.store.set(provider, JSON.stringify({ version: 1, fields } satisfies StoredRecord));
    return this.status(provider);
  }
  async clear(provider: CredentialProvider): Promise<CredentialStatus> {
    // A tombstone also disables environment fallback until a complete new save.
    await this.options.store.set(provider, JSON.stringify({ version: 1, disabled: true } satisfies StoredRecord));
    return this.status(provider);
  }
  async status(provider: CredentialProvider): Promise<CredentialStatus> {
    let stored: StoredRecord | null = null;
    let storedError: CredentialStatus['errorCode'];
    try { stored = await this.stored(provider); } catch { storedError = 'CREDENTIAL_DECRYPT_FAILED'; }
    const disabled = stored && 'disabled' in stored;
    let values: Partial<Record<string, string>> = {};
    let errorCode = storedError;
    if (!disabled && !errorCode) {
      try { values = await this.get(provider) ?? (stored ? {} : this.fallback[provider] ?? {}); }
      catch (error) { errorCode = error instanceof DomainError && error.code === 'MASTER_KEY_REQUIRED' ? 'MASTER_KEY_REQUIRED' : 'CREDENTIAL_DECRYPT_FAILED'; }
    }
    const fields = Object.fromEntries(credentialFields[provider].map(field => {
      const value = values[field];
      return [field, { configured: Boolean(value) || Boolean(stored && 'fields' in stored && stored.fields[field]), suffix: value && value.length > 4 ? value.slice(-4) : null }];
    }));
    return {
      provider, configured: !disabled && !errorCode && credentialFields[provider].every(field => Boolean(values[field])),
      stored: Boolean(stored) || Boolean(storedError), source: disabled ? 'disabled' : stored || storedError ? 'encrypted' : Object.values(values).some(Boolean) ? 'environment' : 'none',
      fields, ...(errorCode ? { errorCode } : {}),
    };
  }
  async statuses(): Promise<Record<CredentialProvider, CredentialStatus>> {
    return { twitterapi_io: await this.status('twitterapi_io'), x_official: await this.status('x_official') };
  }
}
