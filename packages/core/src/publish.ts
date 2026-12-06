import { createHash, randomUUID } from 'node:crypto';
import twitterText from 'twitter-text';
import { BudgetGuard } from './budget.js';
import { assertMicros, DomainError } from './errors.js';
import type { CacheStore, PublishInput, PublishTask, TaskStore, WriteAdapter } from './types.js';

export function validateTweet(content: string): void {
  const parsed = twitterText.parseTweet(content);
  if (!content.trim() || !parsed.valid || parsed.weightedLength > 280) {
    throw new DomainError('INVALID_POST', 422, 'Post text must contain 1–280 weighted characters');
  }
}

export function preparePublish(input: PublishInput): { content: string; replyContent: string | null } {
  const content = input.content.trim();
  const urls = twitterText.extractUrlsWithIndices(content);
  if (urls.length > 0 && !input.allowUrl && !input.splitUrlToReply) {
    throw new DomainError('URL_CONFIRMATION_REQUIRED', 422, 'This post contains a URL; confirm its configured fee or choose a separate reply');
  }
  if (urls.length > 0 && input.splitUrlToReply) {
    let main = content;
    for (const { indices } of [...urls].reverse()) main = main.slice(0, indices[0]) + main.slice(indices[1]);
    main = main.trim();
    const replyContent = [...new Set(urls.map((url) => url.url))].join('\n');
    validateTweet(main);
    validateTweet(replyContent);
    return { content: main, replyContent };
  }
  validateTweet(content);
  return { content, replyContent: null };
}

export class PublishService {
  private readonly now: () => Date;
  constructor(private readonly options: {
    writer: WriteAdapter; cache: CacheStore; tasks: TaskStore; budget: BudgetGuard; now?: () => Date;
  }) {
    this.now = options.now ?? (() => new Date());
    assertMicros(options.writer.textCostMicros, 'textCostMicros');
    assertMicros(options.writer.urlCostMicros, 'urlCostMicros');
  }

  async publish(input: PublishInput): Promise<PublishTask> {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(input.idempotencyKey)) {
      throw new DomainError('INVALID_IDEMPOTENCY_KEY', 422, 'idempotencyKey must have 8–128 letters, digits, dots, underscores, colons or hyphens');
    }
    const normalized = { mode: this.options.writer.mode, content: input.content.trim(), allowUrl: input.allowUrl, splitUrlToReply: input.splitUrlToReply };
    const requestHash = createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
    const { writer, tasks, cache, budget } = this.options;
    const confirmed = (task: PublishTask) => Boolean(task.publishedTweetId && (!task.replyContent || task.replyTweetId));
    const recoverConfirmed = async (task: PublishTask): Promise<PublishTask> => {
      if (task.status !== 'published' && confirmed(task)) {
        task.status = 'published';
        task.errorMessage = null;
        task.updatedAt = this.now().toISOString();
        await tasks.update(task);
      }
      return task;
    };
    return cache.withLock(`publish:${input.idempotencyKey}`, async () => {
      const existing = await tasks.getByKey(input.idempotencyKey);
      if (existing) {
        if (existing.requestHash !== requestHash) throw new DomainError('IDEMPOTENCY_CONFLICT', 409, 'This idempotency key belongs to different content or publishing options');
        return recoverConfirmed(existing);
      }
      const prepared = preparePublish(input);
      const mainCost = twitterText.extractUrlsWithIndices(prepared.content).length > 0 ? writer.urlCostMicros : writer.textCostMicros;
      const totalCost = mainCost + (prepared.replyContent ? writer.urlCostMicros : 0);
      assertMicros(totalCost, 'combined publish cost');
      const reservation = await budget.reserve({ amountMicros: totalCost, kind: 'write', provider: writer.mode === 'mock' ? 'mock' : 'x_official', operationKey: input.idempotencyKey });
      const createdAt = this.now().toISOString();
      let task: PublishTask = {
        id: randomUUID(), mode: writer.mode, idempotencyKey: input.idempotencyKey, requestHash,
        content: prepared.content, replyContent: prepared.replyContent, status: 'publishing',
        publishedTweetId: null, replyTweetId: null, estimatedCostMicros: totalCost,
        errorMessage: null, createdAt, updatedAt: createdAt,
      };
      try {
        const stored = await tasks.create(task);
        if (stored.id !== task.id) {
          await budget.settle(reservation, { status: 'released', costMicros: 0, itemsCount: 0 });
          if (stored.requestHash !== requestHash) throw new DomainError('IDEMPOTENCY_CONFLICT', 409, 'This idempotency key belongs to a different request');
          return recoverConfirmed(stored);
        }
        task = stored;
      } catch (error) {
        // No upstream call has occurred. The reservation can be released safely.
        await budget.settle(reservation, { status: 'released', costMicros: 0, itemsCount: 0 });
        throw error;
      }
      let settled = false;
      try {
        const main = await writer.publish(task.content);
        if (!main.id) throw new DomainError('INVALID_UPSTREAM_RESPONSE', 502, 'The provider did not return a post ID');
        task.publishedTweetId = main.id;
        task.updatedAt = this.now().toISOString();
        // Persist the main ID before sending its reply. A retry always returns this task.
        await tasks.update(task);
        if (task.replyContent) {
          const reply = await writer.publish(task.replyContent, main.id);
          if (!reply.id) throw new DomainError('INVALID_UPSTREAM_RESPONSE', 502, 'The provider did not return a reply ID');
          task.replyTweetId = reply.id;
          task.updatedAt = this.now().toISOString();
          await tasks.update(task);
        }
        await budget.settle(reservation, { status: 'charged', costMicros: totalCost, itemsCount: task.replyContent ? 2 : 1, httpStatus: 201 });
        settled = true;
        task.status = 'published';
        task.updatedAt = this.now().toISOString();
        await tasks.update(task);
        return task;
      } catch (error) {
        if (confirmed(task)) {
          // All provider IDs are known. Retrying persistence cannot publish duplicates.
          if (!settled) await budget.settle(reservation, { status: 'charged', costMicros: totalCost, itemsCount: task.replyContent ? 2 : 1, httpStatus: 201 });
          task.status = 'published';
          task.errorMessage = null;
          task.updatedAt = this.now().toISOString();
          await tasks.update(task);
          return task;
        }
        if (!settled) await budget.settle(reservation, { status: 'uncertain', costMicros: totalCost, itemsCount: task.publishedTweetId ? 1 : 0 });
        task.status = task.publishedTweetId && task.replyContent && !task.replyTweetId ? 'partial' : 'uncertain';
        task.errorMessage = error instanceof DomainError ? error.code : 'UPSTREAM_RESULT_UNKNOWN';
        task.updatedAt = this.now().toISOString();
        await tasks.update(task);
        return task;
      }
    });
  }
}
