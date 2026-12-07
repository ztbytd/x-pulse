import type { Mode, Post, PublishInput } from './types.js';

export type ScheduleStatus = 'scheduled' | 'running' | 'completed' | 'failed' | 'cancelled' | 'uncertain' | 'blocked';
export interface ScheduleInput extends PublishInput {
  scheduledAt: string;
  mediaIds?: string[];
  mediaVersions?: number[];
  /** Public source references for preview; they are not uploaded media attachments. */
  sourcePosts?: Post[];
}
export interface ScheduledPost {
  id: string;
  mode: Mode;
  content: string;
  allowUrl: boolean;
  splitUrlToReply: boolean;
  mediaIds: string[];
  mediaVersions: number[];
  idempotencyKey: string;
  requestHash: string;
  scheduledAt: string;
  status: ScheduleStatus;
  attempts: number;
  nextAttemptAt: string | null;
  publishedTaskId: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  sourcePosts?: Post[];
}
export interface ScheduledStore {
  list(mode: Mode): Promise<ScheduledPost[]>;
  get(id: string, mode: Mode): Promise<ScheduledPost | null>;
  getByKey(key: string): Promise<ScheduledPost | null>;
  create(post: ScheduledPost): Promise<ScheduledPost>;
  claim(id: string, mode: Mode, now: string): Promise<ScheduledPost | null>;
  update(post: ScheduledPost, expectedStatus?: ScheduleStatus): Promise<boolean>;
  cancel(id: string, mode: Mode, now: string): Promise<ScheduledPost | null>;
}
