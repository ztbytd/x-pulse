import { TwitterApi } from 'twitter-api-v2';
import {
  DomainError, type CredentialProvider, type CredentialValues, type CredentialVault,
  type FeedQuery, type ReadAdapter, type WriteAdapter,
} from '@x-pulse/core';
import { TwitterApiIoReader, XOfficialWriter } from './index.js';
import type { XOAuth2Service } from './x-oauth2.js';

function checkPrice(value: number, zeroAllowed = false): number {
  if (!Number.isSafeInteger(value) || value < (zeroAllowed ? 0 : 1)) throw new DomainError('INVALID_PRICE', 422, '服务费率需要是明确配置的整数微美元。');
  return value;
}

export interface ManagedReadOptions {
  vault: CredentialVault;
  readPageCostMicros: number;
  trendsRequestCostMicros: number;
  fetcher?: typeof fetch;
  now?: () => Date;
  readerFactory?: (credentials: CredentialValues['twitterapi_io']) => ReadAdapter;
}
export class ManagedReadAdapter implements ReadAdapter {
  readonly mode = 'live' as const;
  readonly maxReadCostMicros: number;
  readonly trendsCostMicros: number;
  constructor(private readonly options: ManagedReadOptions) {
    this.maxReadCostMicros = checkPrice(options.readPageCostMicros);
    this.trendsCostMicros = checkPrice(options.trendsRequestCostMicros);
  }
  async ensureReady(): Promise<void> { await this.options.vault.require('twitterapi_io'); }
  private async reader(): Promise<ReadAdapter> {
    const credentials = await this.options.vault.require('twitterapi_io');
    return this.options.readerFactory?.(credentials) ?? new TwitterApiIoReader({ ...credentials, readPageCostMicros: this.maxReadCostMicros, trendsRequestCostMicros: this.trendsCostMicros, fetcher: this.options.fetcher, now: this.options.now });
  }
  async search(query: FeedQuery) { return (await this.reader()).search(query); }
  async trends(woeid: number) { return (await this.reader()).trends(woeid); }
}

export interface ManagedWritePricing {
  textCostMicros: number;
  urlCostMicros: number;
  mediaUploadCostMicros: number;
  mediaMetadataCostMicros: number;
}
export interface ManagedWriteOptions {
  vault: CredentialVault;
  oauth2?: XOAuth2Service;
  pricing: ManagedWritePricing;
  writerFactory?: (credentials: CredentialValues['x_official'], pricing: ManagedWritePricing) => WriteAdapter;
  oauth2WriterFactory?: (accessToken: string, pricing: ManagedWritePricing) => WriteAdapter;
}
export class ManagedWriteAdapter implements WriteAdapter {
  readonly mode = 'live' as const;
  readonly textCostMicros: number;
  readonly urlCostMicros: number;
  readonly mediaUploadCostMicros: number;
  readonly mediaMetadataCostMicros: number;
  constructor(private readonly options: ManagedWriteOptions) {
    this.textCostMicros = checkPrice(options.pricing.textCostMicros);
    this.urlCostMicros = checkPrice(options.pricing.urlCostMicros);
    this.mediaUploadCostMicros = checkPrice(options.pricing.mediaUploadCostMicros, true);
    this.mediaMetadataCostMicros = checkPrice(options.pricing.mediaMetadataCostMicros, true);
  }
  async ensureReady(): Promise<void> {
    if (await this.options.oauth2?.hasClient()) { await this.options.oauth2!.accessToken(); return; }
    await this.options.vault.require('x_official');
  }
  async snapshot(): Promise<WriteAdapter> { return this.writer(); }
  private async writer(): Promise<WriteAdapter> {
    if (await this.options.oauth2?.hasClient()) {
      const accessToken = await this.options.oauth2!.accessToken();
      return this.options.oauth2WriterFactory?.(accessToken, this.options.pricing) ?? new XOfficialWriter({ bearerToken: accessToken, ...this.options.pricing });
    }
    const credentials = await this.options.vault.require('x_official');
    return this.options.writerFactory?.(credentials, this.options.pricing) ?? new XOfficialWriter({ ...credentials, ...this.options.pricing });
  }
  async publish(...args: Parameters<WriteAdapter['publish']>) { return (await this.writer()).publish(...args); }
  async uploadMedia(...args: Parameters<NonNullable<WriteAdapter['uploadMedia']>>) {
    const writer = await this.writer();
    if (!writer.uploadMedia) throw new DomainError('MEDIA_UNSUPPORTED', 501, '该发布适配器尚未提供媒体上传。');
    return writer.uploadMedia(...args);
  }
  async setMediaMetadata(...args: Parameters<NonNullable<WriteAdapter['setMediaMetadata']>>) {
    const writer = await this.writer();
    if (!writer.setMediaMetadata) throw new DomainError('MEDIA_UNSUPPORTED', 501, '该发布适配器尚未提供媒体描述写入。');
    return writer.setMediaMetadata(...args);
  }
}

export interface IdentityClient { getMe(): Promise<{ data: { username: string } }> }
export interface ConnectionTesterOptions {
  vault: CredentialVault;
  oauth2?: XOAuth2Service;
  readCostMicros?: number;
  xCostMicros?: number;
  fetcher?: typeof fetch;
  identityClientFactory?: (credentials: CredentialValues['x_official']) => IdentityClient;
  oauth2IdentityClientFactory?: (accessToken: string) => IdentityClient;
}
export class ManagedConnectionTester {
  constructor(private readonly options: ConnectionTesterOptions) {}
  maxCostMicros(provider: CredentialProvider): number {
    const value = provider === 'twitterapi_io' ? this.options.readCostMicros : this.options.xCostMicros;
    if (value === undefined || !Number.isSafeInteger(value) || value <= 0) throw new DomainError('CONNECTION_PRICE_REQUIRED', 422, '请在服务端配置该服务的连接测试费率。');
    return value;
  }
  async ensureReady(provider: CredentialProvider): Promise<void> {
    this.maxCostMicros(provider);
    if (provider === 'x_official' && await this.options.oauth2?.hasClient()) { await this.options.oauth2!.accessToken(); return; }
    await this.options.vault.require(provider);
  }
  async test(provider: CredentialProvider): Promise<{ handle?: string }> {
    this.maxCostMicros(provider);
    if (provider === 'twitterapi_io') {
      const credentials = await this.options.vault.require(provider);
      try {
        // Provider documentation: GET /oapi/my/info verifies the key and returns
        // its credit balance. The balance is deliberately not returned to UI.
        const response = await (this.options.fetcher ?? fetch)('https://api.twitterapi.io/oapi/my/info', { headers: { 'X-API-Key': credentials.apiKey }, signal: AbortSignal.timeout(3000), redirect: 'error' });
        const data: unknown = response.ok ? await response.json() : null;
        if (!data || typeof data !== 'object' || !('recharge_credits' in data) || typeof data.recharge_credits !== 'number' || !Number.isFinite(data.recharge_credits)) throw new Error('Invalid connection response');
        return {};
      } catch { throw new DomainError('CONNECTION_FAILED', 502, '读取服务连接未验证成功。'); }
    }
    if (await this.options.oauth2?.hasClient()) {
      const accessToken = await this.options.oauth2!.accessToken();
      try {
        const client = this.options.oauth2IdentityClientFactory?.(accessToken) ?? {
          getMe: async () => {
            const response = await (this.options.fetcher ?? fetch)('https://api.x.com/2/users/me', { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10_000), redirect: 'error' });
            if (!response.ok) throw new Error('Identity request failed');
            return response.json() as Promise<{ data: { username: string } }>;
          },
        };
        const result = await client.getMe();
        if (!/^[A-Za-z0-9_]{1,64}$/.test(result.data.username)) throw new Error('Invalid connection response');
        return { handle: result.data.username };
      } catch { throw new DomainError('CONNECTION_FAILED', 502, 'X 官方服务连接未验证成功。'); }
    }
    const credentials = await this.options.vault.require(provider);
    try {
      const client = this.options.identityClientFactory?.(credentials) ?? (() => {
        const api = new TwitterApi(credentials).v2;
        return { getMe: () => api.get<{ data: { username: string } }>('users/me', {}, { timeout: 10_000 }) };
      })();
      const result = await client.getMe();
      if (!/^[A-Za-z0-9_]{1,64}$/.test(result.data.username)) throw new Error('Invalid connection response');
      return { handle: result.data.username };
    } catch { throw new DomainError('CONNECTION_FAILED', 502, 'X 官方服务连接未验证成功。'); }
  }
}
