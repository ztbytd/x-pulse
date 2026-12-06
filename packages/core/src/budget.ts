import { randomUUID } from 'node:crypto';
import { assertMicros, assertMonth, DomainError } from './errors.js';
import type { LedgerStore, Mode, UsageKind } from './types.js';

export class BudgetGuard {
  private limitMicros: number;
  private readonly now: () => Date;
  private readonly mode?: Mode;

  constructor(private readonly ledger: LedgerStore, options: { monthlyLimitMicros: number; mode?: Mode; now?: () => Date }) {
    assertMicros(options.monthlyLimitMicros, 'monthlyLimitMicros');
    this.limitMicros = options.monthlyLimitMicros;
    this.now = options.now ?? (() => new Date());
    this.mode = options.mode;
  }

  get monthlyLimitMicros(): number { return this.limitMicros; }

  updateLimit(monthlyLimitMicros: number): void {
    assertMicros(monthlyLimitMicros, 'monthlyLimitMicros');
    // Existing reservations remain held by the ledger, including after lowering.
    this.limitMicros = monthlyLimitMicros;
  }

  async reserve(input: { amountMicros: number; kind: UsageKind; provider: string; operationKey: string }): Promise<string> {
    assertMicros(input.amountMicros);
    const createdAt = this.now().toISOString();
    const id = randomUUID();
    const allowed = await this.ledger.reserve({
      id, month: createdAt.slice(0, 7), createdAt, limitMicros: this.monthlyLimitMicros, mode: this.mode, ...input,
    });
    if (!allowed) throw new DomainError('BUDGET_EXCEEDED', 503, 'Monthly API budget is exhausted or reserved by another operation');
    return id;
  }

  async settle(id: string, input: Parameters<LedgerStore['settle']>[1]): Promise<void> {
    assertMicros(input.costMicros, 'costMicros');
    assertMicros(input.unusedMicros ?? 0, 'unusedMicros');
    if (!Number.isSafeInteger(input.itemsCount) || input.itemsCount < 0) {
      throw new DomainError('INVALID_ITEM_COUNT', 422, 'itemsCount must be a non-negative safe integer');
    }
    await this.ledger.settle(id, input);
  }

  async cacheHit(): Promise<void> {
    const createdAt = this.now().toISOString();
    await this.ledger.recordCacheHit(createdAt.slice(0, 7), createdAt);
  }

  async summary(month = this.now().toISOString().slice(0, 7)) {
    assertMonth(month);
    return this.ledger.summary(month);
  }

  async records(month = this.now().toISOString().slice(0, 7)) {
    assertMonth(month);
    return this.ledger.records(month);
  }
}
