import type { CredentialProvider, SecretStore } from './secrets.js';

export class MemorySecrets implements SecretStore {
  private readonly rows = new Map<CredentialProvider, string>();
  async get(provider: CredentialProvider): Promise<string | null> { return this.rows.get(provider) ?? null; }
  async set(provider: CredentialProvider, encryptedRecord: string): Promise<void> { this.rows.set(provider, encryptedRecord); }
}
