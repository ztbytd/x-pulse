import type { AutoPlan, AutoRun, AutoRunQuery, AutoRunStatus, AutomationStore, Mode } from '@x-pulse/core';
import { PrismaClient, Prisma } from './generated/prisma/client.js';

function planFromRow(row: Prisma.AutoPostPlanGetPayload<object>): AutoPlan {
  return { ...(row.payload as unknown as AutoPlan), id: row.id, mode: row.mode as Mode, revision: row.revision, archived: row.archived, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}
function runFromRow(row: Prisma.AutoPostRunGetPayload<object>): AutoRun {
  return { ...(row.payload as unknown as AutoRun), id: row.id, planId: row.planId, mode: row.mode as Mode, day: row.day, slot: row.slot, planRevision: row.planRevision, scheduledAt: row.scheduledAt.toISOString(), status: row.status as AutoRunStatus, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}
function planData(plan: AutoPlan) { return { id: plan.id, mode: plan.mode, revision: plan.revision, archived: plan.archived, payload: plan as unknown as Prisma.InputJsonValue, createdAt: new Date(plan.createdAt), updatedAt: new Date(plan.updatedAt) }; }
function runData(run: AutoRun) { return { id: run.id, planId: run.planId, mode: run.mode, day: run.day, slot: run.slot, planRevision: run.planRevision, scheduledAt: new Date(run.scheduledAt), status: run.status, payload: run as unknown as Prisma.InputJsonValue, createdAt: new Date(run.createdAt), updatedAt: new Date(run.updatedAt) }; }

export class PrismaAutomationStore implements AutomationStore {
  constructor(private readonly prisma: PrismaClient) {}
  async listPlans(mode: Mode): Promise<AutoPlan[]> { return (await this.prisma.autoPostPlan.findMany({ where: { mode, archived: false }, orderBy: { createdAt: 'desc' } })).map(planFromRow); }
  async getPlan(id: string, mode: Mode): Promise<AutoPlan | null> { const row = await this.prisma.autoPostPlan.findFirst({ where: { id, mode } }); return row ? planFromRow(row) : null; }
  async savePlan(plan: AutoPlan, expectedRevision?: number): Promise<boolean> {
    const data = planData(plan);
    if (expectedRevision === undefined) { try { await this.prisma.autoPostPlan.create({ data }); return true; } catch (error) { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return false; throw error; } }
    const { id, mode, createdAt, ...update } = data;
    return (await this.prisma.autoPostPlan.updateMany({ where: { id, mode, revision: expectedRevision }, data: update })).count === 1;
  }
  async listRuns(mode: Mode, options: AutoRunQuery = {}): Promise<AutoRun[]> {
    return (await this.prisma.autoPostRun.findMany({ where: { mode, ...(options.planId ? { planId: options.planId } : {}), ...(options.day ? { day: options.day } : {}), ...(options.planRevision === undefined ? {} : { planRevision: options.planRevision }), ...(options.statuses ? { status: { in: options.statuses } } : {}), ...(options.scheduledBefore ? { scheduledAt: { lte: new Date(options.scheduledBefore) } } : {}) }, orderBy: [{ scheduledAt: 'desc' }, { createdAt: 'desc' }], take: Math.max(1, Math.min(10000, options.limit ?? 200)) })).map(runFromRow);
  }
  async getRun(id: string, mode: Mode): Promise<AutoRun | null> { const row = await this.prisma.autoPostRun.findFirst({ where: { id, mode } }); return row ? runFromRow(row) : null; }
  async createRun(run: AutoRun): Promise<AutoRun> {
    const where = { planId_day_planRevision_slot: { planId: run.planId, day: run.day, planRevision: run.planRevision, slot: run.slot } };
    try { return runFromRow(await this.prisma.autoPostRun.upsert({ where, create: runData(run), update: {} })); }
    catch (error) { if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error; return runFromRow(await this.prisma.autoPostRun.findUniqueOrThrow({ where })); }
  }
  async updateRun(run: AutoRun, expectedStatus?: AutoRunStatus): Promise<boolean> {
    const { id, mode, planId, day, slot, planRevision, createdAt, ...update } = runData(run);
    return (await this.prisma.autoPostRun.updateMany({ where: { id, mode, ...(expectedStatus ? { status: expectedStatus } : {}) }, data: update })).count === 1;
  }
}
