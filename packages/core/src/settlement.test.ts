import { describe, expect, it } from 'vitest';
import { BudgetGuard, MemoryLedger } from './index.js';

describe('partially exposed uncertain reservations', () => {
  it('holds only steps that might have reached the provider and retains the original reservation audit', async () => {
    const ledger = new MemoryLedger(); const budget = new BudgetGuard(ledger, { monthlyLimitMicros: 100 });
    const id = await budget.reserve({ amountMicros: 80, kind: 'write', provider: 'test', operationKey: 'media-combination' });
    await budget.settle(id, { status: 'uncertain', costMicros: 10, unusedMicros: 60, itemsCount: 0 });
    await budget.settle(id, { status: 'uncertain', costMicros: 10, unusedMicros: 60, itemsCount: 0 });
    expect(await budget.summary()).toMatchObject({ spentMicros: 20, reservedMicros: 0 });
    expect((await budget.records())[0]).toMatchObject({ reservedMicros: 80, costMicros: 20, status: 'uncertain' });
    expect((await budget.records())[0]).not.toHaveProperty('unusedMicros');
    await expect(budget.settle(id, { status: 'uncertain', costMicros: 10, unusedMicros: 50, itemsCount: 0 })).rejects.toMatchObject({ code: 'SETTLEMENT_CONFLICT' });
  });
  it('preserves the full reserve when no unused amount is proven', async () => {
    const budget = new BudgetGuard(new MemoryLedger(), { monthlyLimitMicros: 100 });
    const id = await budget.reserve({ amountMicros: 80, kind: 'write', provider: 'test', operationKey: 'unknown' });
    await budget.settle(id, { status: 'uncertain', costMicros: 0, itemsCount: 0 });
    expect((await budget.summary()).spentMicros).toBe(80);
  });
  it('rejects invalid exposure, negative amounts and non-uncertain use without changing the hold', async () => {
    const budget = new BudgetGuard(new MemoryLedger(), { monthlyLimitMicros: 100 });
    const id = await budget.reserve({ amountMicros: 80, kind: 'write', provider: 'test', operationKey: 'validation' });
    for (const input of [
      { status: 'uncertain' as const, costMicros: 21, unusedMicros: 60, itemsCount: 0 },
      { status: 'uncertain' as const, costMicros: 0, unusedMicros: 81, itemsCount: 0 },
      { status: 'uncertain' as const, costMicros: 0, unusedMicros: -1, itemsCount: 0 },
      { status: 'charged' as const, costMicros: 20, unusedMicros: 60, itemsCount: 0 },
    ]) await expect(budget.settle(id, input)).rejects.toBeDefined();
    expect((await budget.summary()).reservedMicros).toBe(80);
  });
});
