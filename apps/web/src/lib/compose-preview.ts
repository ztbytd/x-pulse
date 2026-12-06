import type { PublishTask } from './types';

export type PreviewSelection = { kind: 'auto' } | { kind: 'editor' } | { kind: 'task'; id: string };

/** History previews never populate the editor or its publish request identity. */
export function resolvePreviewTask(tasks: PublishTask[], selection: PreviewSelection, editorHasContent: boolean): PublishTask | null {
  if (selection.kind === 'task') return tasks.find(task => task.id === selection.id) ?? null;
  if (selection.kind === 'editor' || editorHasContent) return null;
  return tasks
    .filter(task => task.mode === 'live' && Boolean(task.publishedTweetId) && ['published', 'partial'].includes(task.status))
    .reduce<PublishTask | null>((latest, task) => !latest || task.createdAt > latest.createdAt ? task : latest, null);
}
