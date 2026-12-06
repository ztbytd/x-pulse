import { randomUUID } from 'node:crypto';
import { validatePreferences, type BudgetSummary, type LedgerStore, type Reservation, type UsageRecord } from '@x-pulse/core';
import { PrismaClient, type Prisma } from './generated/prisma/client.js';

function nonnegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a nonnegative safe integer`);
}

function toRecord(row: Prisma.ApiUsageLogGetPayload<object>): UsageRecord {
  return {
    ...row,
    reservedMicros: Number(row.reservedMicros),
    costMicros: Number(row.costMicros),
    createdAt: row.createdAt.toISOString(),
    ...(row.httpStatus === null ? { httpStatus: undefined } : { httpStatus: row.httpStatus }),
  };
}

export class PrismaLedger implements LedgerStore {
  constructor(private readonly prisma: PrismaClient, private readonly options: { preferencesKeyPrefix?: string } = {}) {}

  async reserve(input: Reservation): Promise<boolean> {
    nonnegativeInteger(input.amountMicros, 'amountMicros');
    nonnegativeInteger(input.limitMicros, 'limitMicros');
    return this.prisma.$transaction(async (tx) => {
      // All reservations for one accounting month take the same transaction lock.
      // Settlement cannot increase the amount already held by a reservation.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.month}, 0))`;
      let limitMicros = input.limitMicros;
      if (input.mode) {
        const key = `${this.options.preferencesKeyPrefix ?? 'preferences:'}${input.mode}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
        const preferences = await tx.systemSetting.findUnique({ where: { key } });
        if (preferences) {
          if (preferences.isSecret) throw new Error('Budget preferences cannot be secret');
          const saved = validatePreferences(JSON.parse(preferences.valueEncrypted));
          limitMicros = Math.round(saved.monthlyBudgetUsd * 1_000_000);
        }
      }
      const existing = await tx.apiUsageLog.findUnique({ where: { id: input.id } });
      if (existing) {
        if (existing.month !== input.month || existing.reservedMicros !== BigInt(input.amountMicros)
          || existing.kind !== input.kind || existing.provider !== input.provider
          || existing.operationKey !== input.operationKey) {
          throw new Error('Reservation id already belongs to a different request');
        }
        return true;
      }
      // One SQL statement sees one MVCC snapshot. Two separate sums could count
      // a concurrent reserved -> charged settlement once in each state.
      const balances = await tx.apiUsageLog.groupBy({
        by: ['status'], where: { month: input.month, status: { in: ['reserved', 'charged', 'uncertain'] } },
        _sum: { reservedMicros: true, costMicros: true },
      });
      const occupied = balances.reduce((total, balance) => total + (
        balance.status === 'reserved' ? balance._sum.reservedMicros ?? 0n : balance._sum.costMicros ?? 0n
      ), 0n);
      if (input.amountMicros > 0 && occupied + BigInt(input.amountMicros) > BigInt(limitMicros)) return false;
      await tx.apiUsageLog.create({ data: {
        id: input.id, month: input.month, kind: input.kind, provider: input.provider,
        operationKey: input.operationKey, reservedMicros: BigInt(input.amountMicros),
        costMicros: 0n, status: 'reserved', createdAt: new Date(input.createdAt),
      } });
      return true;
    }, { timeout: 10000 });
  }

  async settle(id: string, input: Parameters<LedgerStore['settle']>[1]): Promise<void> {
    nonnegativeInteger(input.costMicros, 'costMicros');
    nonnegativeInteger(input.itemsCount, 'itemsCount');
    nonnegativeInteger(input.unusedMicros ?? 0, 'unusedMicros');
    // updateMany gives the state transition a compare-and-swap condition; two
    // workers cannot independently turn the same reservation into different costs.
    const reservation = await this.prisma.apiUsageLog.findUniqueOrThrow({ where: { id } });
    const unused = BigInt(input.unusedMicros ?? 0);
    if (unused > reservation.reservedMicros || (input.status !== 'uncertain' && unused !== 0n)) throw new RangeError('Unused cost is valid only for an uncertain reservation and must fit its reserved maximum');
    const exposed = reservation.reservedMicros - unused;
    const cost = input.status === 'released' ? 0n
      : input.status === 'uncertain' ? exposed : BigInt(input.costMicros);
    if (BigInt(input.costMicros) > exposed) {
      throw new RangeError('Settlement exceeds the reserved maximum cost');
    }
    if (input.status === 'released' && input.costMicros !== 0) throw new RangeError('Released reservation must have zero cost');
    const data = { status: input.status, costMicros: cost, itemsCount: input.itemsCount, httpStatus: input.httpStatus ?? null };
    const updated = await this.prisma.apiUsageLog.updateMany({ where: { id, status: 'reserved' }, data });
    if (updated.count === 1) return;
    const current = await this.prisma.apiUsageLog.findUniqueOrThrow({ where: { id } });
    if (current.status !== data.status || current.costMicros !== cost || current.itemsCount !== data.itemsCount
      || current.httpStatus !== data.httpStatus) throw new Error('Reservation is already settled with a different result');
  }

  async recordCacheHit(month: string, createdAt: string): Promise<void> {
    await this.prisma.apiUsageLog.create({ data: {
      id: randomUUID(), month, kind: 'read', provider: 'cache', operationKey: 'cache-hit',
      reservedMicros: 0n, costMicros: 0n, status: 'charged', cacheHit: true, createdAt: new Date(createdAt),
    } });
  }

  async summary(month: string): Promise<BudgetSummary> {
    const groups = await this.prisma.apiUsageLog.groupBy({
      by: ['kind', 'status', 'cacheHit'], where: { month },
      _sum: { reservedMicros: true, costMicros: true }, _count: { _all: true },
    });
    const result: BudgetSummary = { month, spentMicros: 0, reservedMicros: 0, readMicros: 0, writeMicros: 0, requests: 0, cacheHits: 0 };
    for (const group of groups) {
      if (group.cacheHit) result.cacheHits += group._count._all;
      else result.requests += group._count._all;
      if (group.status === 'reserved') result.reservedMicros += Number(group._sum.reservedMicros ?? 0n);
      if (group.status === 'charged' || group.status === 'uncertain') {
        const cost = Number(group._sum.costMicros ?? 0n);
        result.spentMicros += cost;
        if (group.kind === 'write') result.writeMicros += cost;
        else result.readMicros += cost;
      }
    }
    return result;
  }

  async records(month: string): Promise<UsageRecord[]> {
    return (await this.prisma.apiUsageLog.findMany({ where: { month }, orderBy: { createdAt: 'desc' } })).map(toRecord);
  }
}
