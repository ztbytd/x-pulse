import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { CredentialVault } from '@x-pulse/core';
import { createDatabaseClient } from './index.js';
import { PrismaSecrets } from './secret-repositories.js';

const url = process.env.DATABASE_URL ?? 'postgresql://xpulse:xpulse_dev@127.0.0.1:15432/xpulse?schema=public';
const namespace = `credential-test-${randomUUID()}`;
const prisma = createDatabaseClient(url);
afterAll(async () => {
  try { await prisma.systemSetting.deleteMany({ where: { key: { in: [`${namespace}:twitterapi_io`, `${namespace}:x_official`] } } }); }
  finally { await prisma.$disconnect(); }
});

describe('durable encrypted credentials', () => {
  it('persists ciphertext across client recreation and clears without restoring environment fallback', async () => {
    const vault = new CredentialVault({ store: new PrismaSecrets(prisma, namespace), masterKey: 'ab'.repeat(32), fallback: { twitterapi_io: { apiKey: 'environment-key-1234' } } });
    await vault.save('twitterapi_io', { apiKey: 'durable-secret-5678' });
    const record = await prisma.systemSetting.findUniqueOrThrow({ where: { key: `${namespace}:twitterapi_io` } });
    expect(record.isSecret).toBe(true);
    expect(record.valueEncrypted).not.toContain('durable-secret-5678');
    const second = createDatabaseClient(url);
    try {
      const restarted = new CredentialVault({ store: new PrismaSecrets(second, namespace), masterKey: 'ab'.repeat(32), fallback: { twitterapi_io: { apiKey: 'environment-key-1234' } } });
      expect((await restarted.require('twitterapi_io')).apiKey).toBe('durable-secret-5678');
      await restarted.clear('twitterapi_io');
      await expect(vault.require('twitterapi_io')).rejects.toMatchObject({ code: 'CREDENTIALS_UNAVAILABLE' });
    } finally { await second.$disconnect(); }
  });
});
