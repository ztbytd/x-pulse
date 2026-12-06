import { describe, expect, it } from 'vitest';
import type { PublishTask } from './types';
import { resolvePreviewTask } from './compose-preview';

function task(id: string, overrides: Partial<PublishTask> = {}): PublishTask {
  return { id, mode: 'live', content: id, replyContent: null, status: 'published', publishedTweetId: id,
    replyTweetId: null, estimatedCostMicros: 15000, errorMessage: null, createdAt: '2026-12-07T01:00:00Z', updatedAt: '2026-12-07T01:00:00Z', ...overrides };
}

describe('compose preview source', () => {
  it('shows the most recent confirmed real post for an empty editor, independently of task order', () => {
    const first = task('first');
    const latest = task('latest', { createdAt: '2026-12-07T02:00:00Z' });
    expect(resolvePreviewTask([latest, task('test', { mode: 'mock' }), task('failed', { status: 'failed', publishedTweetId: null }), first], { kind: 'auto' }, false)).toBe(latest);
  });
  it('keeps current work and a deliberate return to the editor in the live preview', () => {
    expect(resolvePreviewTask([task('posted')], { kind: 'auto' }, true)).toBeNull();
    expect(resolvePreviewTask([task('posted')], { kind: 'editor' }, false)).toBeNull();
  });
  it('allows an explicit history selection while editing and handles a removed record', () => {
    const record = task('posted', { replyContent: 'https://example.com', mediaIds: ['image-id'] });
    const records = [record];
    expect(resolvePreviewTask(records, { kind: 'task', id: record.id }, true)).toBe(record);
    expect(resolvePreviewTask(records, { kind: 'task', id: 'removed' }, true)).toBeNull();
  });
});
