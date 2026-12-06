import type { SecretStore } from './secrets.js';

export class MemorySecrets implements SecretStore {
  private readonly rows = new Map<string, string>();
  async get(provider: string): Promise<string | null> { return this.rows.get(provider) ?? null; }
  async set(provider: string, encryptedRecord: string): Promise<void> { this.rows.set(provider, encryptedRecord); }
}
