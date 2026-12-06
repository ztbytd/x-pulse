import type { CredentialProvider, SecretStore } from '@x-pulse/core';
import type { PrismaClient } from './generated/prisma/client.js';

export class PrismaSecrets implements SecretStore {
  constructor(private readonly prisma: PrismaClient, private readonly namespace = 'credential') {}
  async get(provider: CredentialProvider): Promise<string | null> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: `${this.namespace}:${provider}` } });
    return row?.isSecret ? row.valueEncrypted : null;
  }
  async set(provider: CredentialProvider, encryptedRecord: string): Promise<void> {
    await this.prisma.systemSetting.upsert({
      where: { key: `${this.namespace}:${provider}` },
      create: { key: `${this.namespace}:${provider}`, valueEncrypted: encryptedRecord, isSecret: true },
      update: { valueEncrypted: encryptedRecord, isSecret: true },
    });
  }
}
