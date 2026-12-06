import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

describe('environment configuration', () => {
  it('starts in local mock memory mode without credentials', () => {
    const config = loadConfig({});
    expect(config.MOCK_MODE).toBe(true);
    expect(config.STORAGE_MODE).toBe('memory');
    expect(config.HOST).toBe('127.0.0.1');
    expect(config.monthlyLimitMicros).toBe(10_000_000);
  });
  it('parses false explicitly and requires persistent live accounting', () => {
    expect(() => loadConfig({ MOCK_MODE: 'false' })).toThrow('ADMIN_TOKEN');
    expect(() => loadConfig({ MOCK_MODE: 'false', ADMIN_TOKEN: 'x'.repeat(32) })).toThrow('STORAGE_MODE');
  });
  it('requires a token for public interfaces', () => {
    expect(() => loadConfig({ HOST: '0.0.0.0' })).toThrow('ADMIN_TOKEN');
    expect(loadConfig({ HOST: '0.0.0.0', ADMIN_TOKEN: 'x'.repeat(32) }).HOST).toBe('0.0.0.0');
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
    expect(() => loadConfig({ MOCK_MODE: 'false', STORAGE_MODE: 'persistent', ADMIN_TOKEN: 'x'.repeat(32) })).toThrow('TWITTERAPI_IO_KEY');
  });
});
