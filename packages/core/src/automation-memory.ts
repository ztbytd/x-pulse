import type { AutoPlan, AutoRun, AutoRunQuery, AutoRunStatus, AutomationStore } from './automation-types.js';
import type { Mode } from './types.js';

export class MemoryAutomationStore implements AutomationStore {
  private readonly plans = new Map<string, AutoPlan>();
  private readonly runs = new Map<string, AutoRun>();
  async listPlans(mode: Mode): Promise<AutoPlan[]> { return structuredClone([...this.plans.values()].filter(row => row.mode === mode && !row.archived).sort((a, b) => b.createdAt.localeCompare(a.createdAt))); }
  async getPlan(id: string, mode: Mode): Promise<AutoPlan | null> { const row = this.plans.get(id); return row?.mode === mode ? structuredClone(row) : null; }
  async savePlan(plan: AutoPlan, expectedRevision?: number): Promise<boolean> {
    const current = this.plans.get(plan.id);
    if (expectedRevision === undefined ? Boolean(current) : !current || current.mode !== plan.mode || current.revision !== expectedRevision) return false;
    this.plans.set(plan.id, structuredClone(plan)); return true;
  }
  async listRuns(mode: Mode, options: AutoRunQuery = {}): Promise<AutoRun[]> {
    return structuredClone([...this.runs.values()].filter(row => row.mode === mode && (!options.planId || row.planId === options.planId) && (!options.day || row.day === options.day) && (options.planRevision === undefined || row.planRevision === options.planRevision) && (!options.statuses || options.statuses.includes(row.status)) && (!options.scheduledBefore || Date.parse(row.scheduledAt) <= Date.parse(options.scheduledBefore))).sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt) || b.createdAt.localeCompare(a.createdAt)).slice(0, Math.max(1, Math.min(10000, options.limit ?? 200))));
  }
  async getRun(id: string, mode: Mode): Promise<AutoRun | null> { const row = this.runs.get(id); return row?.mode === mode ? structuredClone(row) : null; }
  async createRun(run: AutoRun): Promise<AutoRun> {
    const existing = [...this.runs.values()].find(row => row.planId === run.planId && row.day === run.day && row.planRevision === run.planRevision && row.slot === run.slot);
    if (existing) return structuredClone(existing);
    this.runs.set(run.id, structuredClone(run)); return structuredClone(run);
  }
  async updateRun(run: AutoRun, expectedStatus?: AutoRunStatus): Promise<boolean> {
    const current = this.runs.get(run.id);
    if (!current || current.mode !== run.mode || (expectedStatus && current.status !== expectedStatus)) return false;
    this.runs.set(run.id, structuredClone(run)); return true;
  }
}
