import type { Post } from './types';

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
export interface AutoPlan extends AutoPlanInput { id: string; mode: 'mock' | 'live'; revision: number; archived: boolean; createdAt: string; updatedAt: string }
export type AutoRunStatus = 'pending' | 'researching' | 'ready' | 'publishing' | 'published' | 'draft' | 'queued' | 'skipped' | 'failed' | 'uncertain';
export interface AutoRun {
  id: string; planId: string; mode: 'mock' | 'live'; day: string; slot: number; planRevision: number;
  scheduledAt: string; status: AutoRunStatus; content: string; topic: string;
  sources: ResearchSource[]; sourceIds: string[]; checks: string[]; reason: string | null;
  publishedTaskId: string | null; publishedTweetId: string | null; attempts: number;
  queuedScheduleId?: string | null; confirmedAt?: string | null;
  createdAt: string; updatedAt: string;
}
export interface AiModelSettings {
  baseUrl: string; model: string; systemPrompt: string; temperature: number; maxOutputTokens: number;
  estimatedCostMicros: number; configured: boolean; apiKeySuffix: string | null;
}
export interface SearchProviderSettings { baseUrl: string; estimatedCostMicros: number; configured: boolean; apiKeySuffix: string | null }
export interface ResearchSettings { provider: SearchProvider; maxResults: number; providers: Record<SearchProvider, SearchProviderSettings> }
export type AiModelSave = Pick<AiModelSettings, 'baseUrl' | 'model' | 'systemPrompt' | 'temperature' | 'maxOutputTokens' | 'estimatedCostMicros'> & { apiKey?: string };
export type ResearchSave = { provider: SearchProvider; maxResults: number; baseUrl: string; estimatedCostMicros: number; apiKey?: string };
