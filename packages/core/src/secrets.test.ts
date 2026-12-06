import { describe, expect, it } from 'vitest';
import { CredentialCipher, CredentialVault } from './secrets.js';
import { MemorySecrets } from './secret-memory.js';

const masterKey = 'ab'.repeat(32);
const xCredentials = { appKey: 'x-app-key-1234', appSecret: 'x-app-secret-5678', accessToken: 'x-access-token-9012', accessSecret: 'x-access-secret-3456' };

describe('AES-256-GCM credential encryption', () => {
  it('uses a fresh random nonce for each encryption', () => {
    const cipher = new CredentialCipher(masterKey);
    const first = cipher.encrypt('twitterapi_io', 'apiKey', 'secret-api-key-value');
    const second = cipher.encrypt('twitterapi_io', 'apiKey', 'secret-api-key-value');
    expect(first).not.toBe(second);
    expect(first).not.toContain('secret-api-key-value');
    expect(cipher.decrypt('twitterapi_io', 'apiKey', first)).toBe('secret-api-key-value');
  });
  it('rejects tampering, swapping providers or fields, and a different master key', () => {
    const cipher = new CredentialCipher(masterKey);
    const encrypted = cipher.encrypt('x_official', 'appKey', xCredentials.appKey);
    const parts = encrypted.split('.');
    parts[3] = (parts[3]![0] === 'A' ? 'B' : 'A') + parts[3]!.slice(1);
    for (const operation of [
      () => cipher.decrypt('x_official', 'appKey', parts.join('.')),
      () => cipher.decrypt('x_official', 'appSecret', encrypted),
      () => cipher.decrypt('twitterapi_io', 'appKey', encrypted),
      () => new CredentialCipher('cd'.repeat(32)).decrypt('x_official', 'appKey', encrypted),
    ]) expect(operation).toThrow('解密');
  });
  it('requires an exact 32-byte hexadecimal key', () => {
    for (const key of ['', 'short', '00'.repeat(31), 'z'.repeat(64)]) expect(() => new CredentialCipher(key)).toThrow('MASTER_KEY');
  });
});

describe('credential vault', () => {
  it('never stores plaintext and exposes only configured state and suffixes', async () => {
    const store = new MemorySecrets();
    const vault = new CredentialVault({ store, masterKey });
    const status = await vault.save('x_official', xCredentials);
    const stored = await store.get('x_official');
    expect(status).toMatchObject({ configured: true, source: 'encrypted', fields: { appKey: { configured: true, suffix: '1234' } } });
    for (const secret of Object.values(xCredentials)) {
      expect(stored).not.toContain(secret);
      expect(JSON.stringify(status)).not.toContain(secret);
    }
    expect(await vault.require('x_official')).toEqual(xCredentials);
  });
  it('refuses writes without a master key or with partial or masked credentials', async () => {
    const store = new MemorySecrets();
    await expect(new CredentialVault({ store }).save('twitterapi_io', { apiKey: 'real-key-1234' })).rejects.toMatchObject({ code: 'MASTER_KEY_REQUIRED' });
    const vault = new CredentialVault({ store, masterKey });
    for (const input of [{ appKey: 'only-one-key' }, { ...xCredentials, accessSecret: '****3456' }, { ...xCredentials, appKey: '••••1234' }, { ...xCredentials, extra: 'not-allowed' }]) {
      await expect(vault.save('x_official', input)).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS_INPUT' });
    }
    expect(await store.get('x_official')).toBeNull();
  });
  it('overrides environment credentials immediately, and an explicit clear disables fallback', async () => {
    const store = new MemorySecrets();
    const vault = new CredentialVault({ store, masterKey, fallback: { twitterapi_io: { apiKey: 'environment-key-1234' } } });
    expect((await vault.require('twitterapi_io')).apiKey).toBe('environment-key-1234');
    await vault.save('twitterapi_io', { apiKey: 'saved-key-5678' });
    expect((await vault.require('twitterapi_io')).apiKey).toBe('saved-key-5678');
    await vault.clear('twitterapi_io');
    expect(await vault.status('twitterapi_io')).toMatchObject({ configured: false, source: 'disabled' });
    await expect(vault.require('twitterapi_io')).rejects.toMatchObject({ code: 'CREDENTIALS_UNAVAILABLE' });
    await vault.save('twitterapi_io', { apiKey: 'replacement-key-9012' });
    expect((await vault.require('twitterapi_io')).apiKey).toBe('replacement-key-9012');
  });
  it('reports a missing or wrong key without exposing stored ciphertext', async () => {
    const store = new MemorySecrets();
    await new CredentialVault({ store, masterKey }).save('twitterapi_io', { apiKey: 'saved-key-1234' });
    const missing = new CredentialVault({ store });
    expect(await missing.status('twitterapi_io')).toMatchObject({ configured: false, errorCode: 'MASTER_KEY_REQUIRED', fields: { apiKey: { configured: true, suffix: null } } });
    await expect(missing.get('twitterapi_io')).rejects.toMatchObject({ code: 'MASTER_KEY_REQUIRED' });
    const wrong = new CredentialVault({ store, masterKey: 'cd'.repeat(32) });
    const status = await wrong.status('twitterapi_io');
    expect(status).toMatchObject({ configured: false, errorCode: 'CREDENTIAL_DECRYPT_FAILED' });
    expect(JSON.stringify(status)).not.toContain((await store.get('twitterapi_io'))!);
  });
  it('does not expose complete short environment values as a suffix', async () => {
    const vault = new CredentialVault({ store: new MemorySecrets(), fallback: { twitterapi_io: { apiKey: 'tiny' } } });
    expect((await vault.status('twitterapi_io')).fields.apiKey).toEqual({ configured: true, suffix: null });
  });
});
