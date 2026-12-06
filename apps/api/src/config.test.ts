import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { hashSync } from 'bcryptjs';

const configuredLogin = {
  ADMIN_USERNAME: 'owner', ADMIN_PASSWORD_HASH: hashSync('configured-password', 10),
  SESSION_SECRET: 's'.repeat(32), ALLOWED_WEB_ORIGINS: 'https://xpulse.example.com', COOKIE_SECURE: 'true',
};

describe('environment configuration', () => {
  it('starts in local mock memory mode without credentials', () => {
    const config = loadConfig({});
    expect(config.MOCK_MODE).toBe(true);
    expect(config.STORAGE_MODE).toBe('memory');
    expect(config.HOST).toBe('127.0.0.1');
    expect(config.monthlyLimitMicros).toBe(10_000_000);
    expect(config.auth).toMatchObject({ username: 'admin', demoAvailable: true, secureCookies: false });
  });
  it('parses false explicitly and requires persistent live accounting', () => {
    expect(() => loadConfig({ MOCK_MODE: 'false' })).toThrow('ADMIN_TOKEN');
    expect(() => loadConfig({ MOCK_MODE: 'false', ADMIN_TOKEN: 'x'.repeat(32) })).toThrow('STORAGE_MODE');
  });
  it('requires a token for public interfaces', () => {
    expect(() => loadConfig({ HOST: '0.0.0.0' })).toThrow('ADMIN_TOKEN');
    expect(() => loadConfig({ HOST: '0.0.0.0', ADMIN_TOKEN: 'x'.repeat(32) })).toThrow('ADMIN_PASSWORD_HASH');
    expect(loadConfig({ HOST: '0.0.0.0', ADMIN_TOKEN: 'x'.repeat(32), ...configuredLogin }).HOST).toBe('0.0.0.0');
  });
  it('disables demo credentials when an administrator login is configured', () => {
    expect(loadConfig(configuredLogin).auth).toMatchObject({ username: 'owner', demoAvailable: false, secureCookies: true, allowedOrigins: ['https://xpulse.example.com'] });
    expect(() => loadConfig({ ADMIN_PASSWORD_HASH: configuredLogin.ADMIN_PASSWORD_HASH })).toThrow('同时配置');
    expect(() => loadConfig({ ADMIN_USERNAME: 'only-name' })).toThrow('同时配置');
  });
  it('requires secure cookies and explicit HTTPS origins outside local mock mode', () => {
    expect(() => loadConfig({ HOST: '0.0.0.0', ADMIN_TOKEN: 'x'.repeat(32), ...configuredLogin, COOKIE_SECURE: 'false' })).toThrow('COOKIE_SECURE');
    expect(() => loadConfig({ HOST: '0.0.0.0', ADMIN_TOKEN: 'x'.repeat(32), ...configuredLogin, ALLOWED_WEB_ORIGINS: 'http://example.com' })).toThrow('HTTPS');
    for (const origin of ['*', 'https://user:pass@example.com', 'https://example.com/path', 'https://example.com?x=1']) expect(() => loadConfig({ ALLOWED_WEB_ORIGINS: origin })).toThrow('ALLOWED_WEB_ORIGINS');
    expect(loadConfig({ ALLOWED_WEB_ORIGINS: 'http://localhost:3000/,http://localhost:3000' }).auth.allowedOrigins).toEqual(['http://localhost:3000']);
  });
  it('represents budgets exactly in microdollars', () => {
    expect(loadConfig({ MONTHLY_BUDGET_USD: '0.000001' }).monthlyLimitMicros).toBe(1);
    expect(loadConfig({ MONTHLY_BUDGET_USD: '12.345678' }).monthlyLimitMicros).toBe(12_345_678);
    expect(() => loadConfig({ MONTHLY_BUDGET_USD: '-1' })).toThrow();
    expect(() => loadConfig({ MONTHLY_BUDGET_USD: '0.0000001' })).toThrow();
  });
  it('rejects incomplete live credentials and redacts invalid values', () => {
    const secret = 'do-not-include-this-value';
    expect(() => loadConfig({ PORT: secret })).toThrow('PORT');
    try { loadConfig({ PORT: secret }); } catch (error) { expect(String(error)).not.toContain(secret); }
    expect(() => loadConfig({ MOCK_MODE: 'false', STORAGE_MODE: 'persistent', ADMIN_TOKEN: 'x'.repeat(32) })).toThrow('READ_PAGE_COST_MICROS');
  });
  it('allows live mode to start without provider keys so the settings page can complete setup', () => {
    const config = loadConfig({ MOCK_MODE: 'false', STORAGE_MODE: 'persistent', ADMIN_TOKEN: 'x'.repeat(32), ...configuredLogin,
      READ_PAGE_COST_MICROS: '3000', TRENDS_REQUEST_COST_MICROS: '1500', X_TEXT_COST_MICROS: '15000', X_URL_COST_MICROS: '200000', X_MEDIA_UPLOAD_COST_MICROS: '0', X_MEDIA_METADATA_COST_MICROS: '5000' });
    expect(config.TWITTERAPI_IO_KEY).toBeUndefined();
    expect(config.X_APP_KEY).toBeUndefined();
    expect(config.auth.demoAvailable).toBe(false);
    expect(config.X_MEDIA_UPLOAD_COST_MICROS).toBe(0);
  });
  it('validates the master key without exposing its contents', () => {
    expect(loadConfig({ MASTER_KEY: 'ab'.repeat(32) }).MASTER_KEY).toBe('ab'.repeat(32));
    const invalid = 'not-a-valid-secret-key';
    try { loadConfig({ MASTER_KEY: invalid }); } catch (error) { expect(String(error)).toContain('MASTER_KEY'); expect(String(error)).not.toContain(invalid); }
  });
});
