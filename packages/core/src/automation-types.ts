import type { Mode, Post, PublishInput, PublishTask } from './types.js';

export type SearchProvider = 'deepseek' | 'tavily' | 'exa' | 'brave';
export type SearchRecency = 'day' | 'week' | 'month' | 'any';
export interface ResearchSource { id: string; title: string; url: string; content: string; publishedAt: string | null; xPost?: Post }
export interface AutoPlanInput {
  name: string; keywords: string[]; prompt: string; enabled: boolean;
  dailyCount: number; timezone: string; startDate: string; endDate: string | null;
  scheduleMode: 'fixed' | 'interval' | 'random'; fixedTimes: string[];
  windowStart: string; windowEnd: string; intervalMinutes: number; minIntervalMinutes: number;
  language: string; maxWeightedLength: number; allowLinks: boolean; hashtags: string[];
  forbiddenWords: string[]; excludedKeywords: string[]; forbiddenTopics: string[];
  runMode: 'publish' | 'draft' | 'review'; recency: SearchRecency;
  useXHotPosts?: boolean; hotPostWindowHours?: 24 | 168; hotPostMinLikes?: number; hotPostMinViews?: number;
}
export interface AutoPlan extends AutoPlanInput { id: string; mode: Mode; revision: number; archived: boolean; createdAt: string; updatedAt: string }
export type AutoRunStatus = 'pending' | 'researching' | 'ready' | 'publishing' | 'published' | 'draft' | 'queued' | 'skipped' | 'failed' | 'uncertain';
export interface AutoRun {
  id: string; planId: string; mode: Mode; day: string; slot: number; planRevision: number;
  scheduledAt: string; status: AutoRunStatus; content: string; topic: string;
  sources: ResearchSource[]; sourceIds: string[]; checks: string[]; reason: string | null;
  publishedTaskId: string | null; publishedTweetId: string | null; attempts: number;
  createdAt: string; updatedAt: string;
  queuedScheduleId?: string | null; confirmedAt?: string | null;
}
export interface AutoRunQuery {
  planId?: string; day?: string; limit?: number; planRevision?: number;
  statuses?: AutoRunStatus[]; scheduledBefore?: string;
}
export interface AutomationStore {
  listPlans(mode: Mode): Promise<AutoPlan[]>;
  getPlan(id: string, mode: Mode): Promise<AutoPlan | null>;
  savePlan(plan: AutoPlan, expectedRevision?: number): Promise<boolean>;
  listRuns(mode: Mode, options?: AutoRunQuery): Promise<AutoRun[]>;
  getRun(id: string, mode: Mode): Promise<AutoRun | null>;
  createRun(run: AutoRun): Promise<AutoRun>;
  updateRun(run: AutoRun, expectedStatus?: AutoRunStatus): Promise<boolean>;
}
export interface GeneratedPost { text: string; topic: string; sourceIds: string[]; skipReason: string | null }
export interface ContentReview { approved: boolean; reasons: string[] }
export interface AutomationContentEngine {
  ensureReady(plan?: AutoPlanInput): Promise<void>;
  hotPosts?(input: { plan: AutoPlanInput; query: string; maxResults: number }): Promise<ResearchSource[]>;
  queries?(input: { plan: AutoPlanInput; recentPosts: string[] }): Promise<string[]>;
  search(input: { query: string; language: string; recency: SearchRecency; maxResults: number }): Promise<ResearchSource[]>;
  generate(input: { plan: AutoPlanInput; sources: ResearchSource[]; recentPosts: string[]; revisionFeedback: string[] }): Promise<GeneratedPost>;
  review(input: { plan: AutoPlanInput; sources: ResearchSource[]; generated: GeneratedPost }): Promise<ContentReview>;
}
export interface AutomationPublisher { publish(input: PublishInput): Promise<PublishTask> }

export interface AiModelSettings {
  baseUrl: string; model: string; systemPrompt: string; temperature: number; maxOutputTokens: number;
  estimatedCostMicros: number; configured: boolean; apiKeySuffix: string | null;
}
export interface SearchProviderSettings { baseUrl: string; estimatedCostMicros: number; configured: boolean; apiKeySuffix: string | null }
export interface ResearchSettings { provider: SearchProvider; maxResults: number; providers: Record<SearchProvider, SearchProviderSettings> }
export type AiModelSave = Pick<AiModelSettings, 'baseUrl' | 'model' | 'systemPrompt' | 'temperature' | 'maxOutputTokens' | 'estimatedCostMicros'> & { apiKey?: string };
export type ResearchSave = { provider: SearchProvider; maxResults: number; baseUrl: string; estimatedCostMicros: number; apiKey?: string };
