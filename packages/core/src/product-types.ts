import type { Mode, Post } from './types.js';

export interface Bookmark {
  id: string;
  mode: Mode;
  post: Post;
  note: string;
  createdAt: string;
}
export interface BookmarkStore {
  list(mode: Mode): Promise<Bookmark[]>;
  save(mode: Mode, input: { post: Post; note: string }): Promise<Bookmark>;
  delete(mode: Mode, id: string): Promise<boolean>;
}
export interface DraftInput {
  content: string;
  allowUrl: boolean;
  splitUrlToReply: boolean;
  mediaIds?: string[];
}
export interface Draft extends DraftInput {
  id: string;
  mode: Mode;
  createdAt: string;
  updatedAt: string;
  mediaIds: string[];
}
export interface DraftStore {
  list(mode: Mode): Promise<Draft[]>;
  create(mode: Mode, input: DraftInput): Promise<Draft>;
  update(mode: Mode, id: string, input: DraftInput): Promise<Draft | null>;
  delete(mode: Mode, id: string): Promise<boolean>;
}
export interface UserPreferences {
  cacheTtlSeconds: number;
  monthlyBudgetUsd: number;
  defaultWoeid: number;
}
export interface PreferencesStore {
  get(mode: Mode): Promise<UserPreferences | null>;
  update(mode: Mode, patch: Partial<UserPreferences>, defaults: UserPreferences): Promise<UserPreferences>;
}

/** Only public UI preferences are accepted by preference repositories. */
export function validatePreferences(input: UserPreferences): UserPreferences {
  const { cacheTtlSeconds, monthlyBudgetUsd, defaultWoeid } = input;
  if (!Number.isInteger(cacheTtlSeconds) || cacheTtlSeconds < 30 || cacheTtlSeconds > 86400
    || !Number.isFinite(monthlyBudgetUsd) || monthlyBudgetUsd < 0 || monthlyBudgetUsd > 999999
    || !/^\d+(?:\.\d{1,6})?$/.test(String(monthlyBudgetUsd))
    || !Number.isSafeInteger(defaultWoeid) || defaultWoeid < 1 || defaultWoeid > 2_147_483_647) {
    throw new RangeError('Invalid user preferences');
  }
  return { cacheTtlSeconds, monthlyBudgetUsd, defaultWoeid };
}
