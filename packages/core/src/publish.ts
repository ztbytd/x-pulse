import { createHash, randomUUID } from 'node:crypto';
import twitterText from 'twitter-text';
import { BudgetGuard } from './budget.js';
import { assertMicros, DomainError } from './errors.js';
import { assertMediaIds, type MediaAsset, type MediaStore } from './media.js';
import type { CacheStore, PublishInput, PublishTask, TaskStore, WriteAdapter } from './types.js';
const credentialFailures = new Set(['CREDENTIALS_UNAVAILABLE', 'MASTER_KEY_REQUIRED', 'CREDENTIAL_DECRYPT_FAILED']);
const retryableFailures = new Set(['UPSTREAM_RETRY_SAFE', 'MEDIA_UPLOAD_FAILED', ...credentialFailures]);
export function validateTweet(content: string, hasMedia = false): void {
    const parsed = twitterText.parseTweet(content);
    if ((!content.trim() && !hasMedia) || (content.trim() && (!parsed.valid || parsed.weightedLength > 280))) {
        throw new DomainError('INVALID_POST', 422, '帖子需含正文或图片，正文最多 280 加权字符。');
    }
}
export function preparePublish(input: PublishInput): {
    content: string;
    replyContent: string | null;
} {
    const content = input.content.trim();
    const hasMedia = Boolean(input.mediaIds?.length);
    const urls = twitterText.extractUrlsWithIndices(content);
    if (urls.length > 0 && !input.allowUrl && !input.splitUrlToReply)
        throw new DomainError('URL_CONFIRMATION_REQUIRED', 422, '正文含链接，请确认费用或将链接拆为回复。');
    if (urls.length > 0 && input.splitUrlToReply) {
        let main = content;
        for (const { indices } of [...urls].reverse())
            main = main.slice(0, indices[0]) + main.slice(indices[1]);
        main = main.trim();
        const replyContent = [...new Set(urls.map(url => url.url))].join('\n');
        validateTweet(main, hasMedia);
        validateTweet(replyContent);
        return { content: main, replyContent };
    }
    validateTweet(content, hasMedia);
    return { content, replyContent: null };
}
export class PublishService {
    private readonly now: () => Date;
    constructor(private readonly options: {
        writer: WriteAdapter;
        cache: CacheStore;
        tasks: TaskStore;
        budget: BudgetGuard;
        media?: MediaStore;
        now?: () => Date;
    }) {
        this.now = options.now ?? (() => new Date());
        assertMicros(options.writer.textCostMicros, 'textCostMicros');
        assertMicros(options.writer.urlCostMicros, 'urlCostMicros');
    }
    publish(input: PublishInput): Promise<PublishTask> { return this.run(input, false); }
    /** Only the scheduler may opt into retrying a confirmed pre-publication failure. */
    retrySafe(input: PublishInput): Promise<PublishTask> { return this.run(input, true); }
    private async run(input: PublishInput, allowSafeRetry: boolean): Promise<PublishTask> {
        if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(input.idempotencyKey))
            throw new DomainError('INVALID_IDEMPOTENCY_KEY', 422, 'idempotencyKey 格式无效。');
        const mediaIds = input.mediaIds ?? [];
        assertMediaIds(mediaIds);
        if (input.mediaVersions && (input.mediaVersions.length !== mediaIds.length || input.mediaVersions.some(v => !Number.isSafeInteger(v) || v < 1)))
            throw new DomainError('INVALID_MEDIA_VERSION', 422, '图片版本标识无效。');
        const { writer: configuredWriter, tasks, cache, budget, media } = this.options;
        const hashFor = (versions: number[]) => {
            const normalized = { mode: configuredWriter.mode, content: input.content.trim(), allowUrl: input.allowUrl, splitUrlToReply: input.splitUrlToReply, ...(mediaIds.length ? { mediaIds, mediaVersions: versions } : {}) };
            return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
        };
        const confirmed = (task: PublishTask) => Boolean(task.publishedTweetId && (!task.replyContent || task.replyTweetId));
        const recover = async (task: PublishTask) => {
            if (task.status !== 'published' && confirmed(task)) {
                task.status = 'published';
                task.errorMessage = null;
                task.updatedAt = this.now().toISOString();
                await tasks.update(task);
            }
            return task;
        };
        const mayRetry = (task: PublishTask) => allowSafeRetry && task.status === 'failed' && !task.publishedTweetId && retryableFailures.has(task.errorMessage ?? '');
        return cache.withLock(`publish:${input.idempotencyKey}`, async () => {
            const existing = await tasks.getByKey(input.idempotencyKey);
            // A completed idempotent request does not need to re-read mutable image metadata.
            if (existing && (!mediaIds.length || input.mediaVersions)) {
                if (existing.requestHash !== hashFor(input.mediaVersions ?? []))
                    throw new DomainError('IDEMPOTENCY_CONFLICT', 409, '此请求标识属于其他内容或发布选项。');
                if (!mayRetry(existing))
                    return recover(existing);
            }
            if (mediaIds.length && !media)
                throw new DomainError('MEDIA_UNAVAILABLE', 503, '媒体存储尚未就绪。');
            const execute = async (assets: MediaAsset[]): Promise<PublishTask> => {
                const versions = assets.map(asset => asset.version);
                const requestHash = hashFor(input.mediaVersions ?? versions);
                if (existing) {
                    if (existing.requestHash !== requestHash)
                        throw new DomainError('IDEMPOTENCY_CONFLICT', 409, '此请求标识属于其他内容、媒体或发布选项。');
                    if (!mayRetry(existing))
                        return recover(existing);
                }
                if (input.mediaVersions && input.mediaVersions.some((version, i) => version !== versions[i]))
                    throw new DomainError('MEDIA_CHANGED', 409, '图片替代文本已变化，请重新确认图片后提交。');
                const prepared = preparePublish(input);
                // Keep every upstream step of this publication on one account.
                // New publications obtain a fresh snapshot after settings change.
                const writer = await configuredWriter.snapshot?.() ?? configuredWriter;
                if (writer.mode !== configuredWriter.mode)
                    throw new DomainError('ADAPTER_MODE_MISMATCH', 503, '发布适配器的运行模式不一致。');
                if (assets.length && !writer.uploadMedia)
                    throw new DomainError('MEDIA_UNAVAILABLE', 503, '当前发布服务不支持图片上传。');
                if (assets.some(asset => asset.alt) && !writer.setMediaMetadata)
                    throw new DomainError('MEDIA_UNAVAILABLE', 503, '当前发布服务不支持图片替代文本。');
                const uploadCost = assets.length ? writer.mediaUploadCostMicros : 0;
                const metadataCost = assets.some(asset => asset.alt) ? writer.mediaMetadataCostMicros : 0;
                if (uploadCost === undefined || metadataCost === undefined)
                    throw new DomainError('PRICING_UNAVAILABLE', 503, '图片上传与替代文本费用尚未配置。');
                assertMicros(uploadCost, 'mediaUploadCostMicros');
                assertMicros(metadataCost, 'mediaMetadataCostMicros');
                // Read and verify local files before reserving budget or contacting any upstream.
                const files = await Promise.all(assets.map(asset => media!.content(writer.mode, asset.id)));
                await writer.ensureReady?.();
                const mainCost = twitterText.extractUrlsWithIndices(prepared.content).length ? writer.urlCostMicros : writer.textCostMicros;
                const mediaTotal = assets.length * uploadCost + assets.filter(asset => asset.alt).length * metadataCost;
                const totalCost = mainCost + mediaTotal + (prepared.replyContent ? writer.urlCostMicros : 0);
                assertMicros(totalCost, 'combined publish cost');
                const reservation = await budget.reserve({ amountMicros: totalCost, kind: 'write', provider: writer.mode === 'mock' ? 'mock' : 'x_official', operationKey: input.idempotencyKey });
                const at = this.now().toISOString();
                let task: PublishTask = existing ? { ...existing, status: 'publishing', errorMessage: null, updatedAt: at } : {
                    id: randomUUID(), mode: writer.mode, idempotencyKey: input.idempotencyKey, requestHash,
                    content: prepared.content, replyContent: prepared.replyContent, mediaIds,
                    status: 'publishing', publishedTweetId: null, replyTweetId: null, estimatedCostMicros: totalCost,
                    errorMessage: null, createdAt: at, updatedAt: at,
                };
                try {
                    if (existing)
                        await tasks.update(task);
                    else {
                        const stored = await tasks.create(task);
                        if (stored.id !== task.id) {
                            await budget.settle(reservation, { status: 'released', costMicros: 0, itemsCount: 0 });
                            if (stored.requestHash !== requestHash)
                                throw new DomainError('IDEMPOTENCY_CONFLICT', 409, '此请求标识属于其他发布。');
                            return recover(stored);
                        }
                        task = stored;
                    }
                }
                catch (error) {
                    await budget.settle(reservation, { status: 'released', costMicros: 0, itemsCount: 0 });
                    throw error;
                }
                let settled = false, mainAttempted = false, exposureMicros = 0, currentStepCost = 0;
                try {
                    const upstreamIds: string[] = [];
                    for (const file of files) {
                        currentStepCost = uploadCost;
                        exposureMicros += currentStepCost;
                        const uploaded = await writer.uploadMedia!(file.data, file.asset.mimeType);
                        if (!uploaded.id)
                            throw new DomainError('MEDIA_UPLOAD_FAILED', 502, '图片上传未返回有效标识。');
                        upstreamIds.push(uploaded.id);
                        if (file.asset.alt) {
                            currentStepCost = metadataCost;
                            exposureMicros += currentStepCost;
                            await writer.setMediaMetadata!(uploaded.id, file.asset.alt);
                        }
                    }
                    mainAttempted = true;
                    currentStepCost = mainCost;
                    exposureMicros += currentStepCost;
                    const main = upstreamIds.length ? await writer.publish(task.content, undefined, upstreamIds) : await writer.publish(task.content);
                    if (!main.id)
                        throw new DomainError('INVALID_UPSTREAM_RESPONSE', 502, '发布未返回有效帖子标识。');
                    task.publishedTweetId = main.id;
                    task.updatedAt = this.now().toISOString();
                    await tasks.update(task);
                    if (task.replyContent) {
                        currentStepCost = writer.urlCostMicros;
                        exposureMicros += currentStepCost;
                        const reply = await writer.publish(task.replyContent, main.id);
                        if (!reply.id)
                            throw new DomainError('INVALID_UPSTREAM_RESPONSE', 502, '回复未返回有效标识。');
                        task.replyTweetId = reply.id;
                        task.updatedAt = this.now().toISOString();
                        await tasks.update(task);
                    }
                    await budget.settle(reservation, { status: 'charged', costMicros: totalCost, itemsCount: (task.replyContent ? 2 : 1) + assets.length, httpStatus: 201 });
                    settled = true;
                    task.status = 'published';
                    task.updatedAt = this.now().toISOString();
                    await tasks.update(task);
                    return task;
                }
                catch (error) {
                    if (confirmed(task)) {
                        if (!settled)
                            await budget.settle(reservation, { status: 'charged', costMicros: totalCost, itemsCount: (task.replyContent ? 2 : 1) + assets.length, httpStatus: 201 });
                        task.status = 'published';
                        task.errorMessage = null;
                        task.updatedAt = this.now().toISOString();
                        await tasks.update(task);
                        return task;
                    }
                    const code = error instanceof DomainError ? error.code : 'UPSTREAM_RESULT_UNKNOWN';
                    if (credentialFailures.has(code))
                        exposureMicros = Math.max(0, exposureMicros - currentStepCost);
                    const definitelyRejected = !task.publishedTweetId && (credentialFailures.has(code) || code === 'UPSTREAM_RETRY_SAFE' || code === 'PUBLISH_REJECTED' || code === 'X_CREDITS_DEPLETED');
                    if (!settled) {
                        if (credentialFailures.has(code))
                            await budget.settle(reservation, { status: exposureMicros ? 'charged' : 'released', costMicros: exposureMicros, itemsCount: assets.length });
                        else
                            await budget.settle(reservation, { status: 'uncertain', costMicros: exposureMicros, unusedMicros: totalCost - exposureMicros, itemsCount: task.publishedTweetId ? 1 : 0 });
                    }
                    if (!mainAttempted || definitelyRejected) {
                        task.status = 'failed';
                        task.errorMessage = credentialFailures.has(code) || definitelyRejected ? code : 'MEDIA_UPLOAD_FAILED';
                    }
                    else {
                        task.status = task.publishedTweetId && task.replyContent && !task.replyTweetId ? 'partial' : 'uncertain';
                        task.errorMessage = code;
                    }
                    task.updatedAt = this.now().toISOString();
                    await tasks.update(task);
                    return task;
                }
            };
            return mediaIds.length ? media!.withAssets(configuredWriter.mode, mediaIds, execute) : execute([]);
        });
    }
}
