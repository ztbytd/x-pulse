import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BudgetGuard, DomainError, FilesystemMediaStore, MemoryMediaStore, MemoryCache, MemoryLedger, MemoryTasks, PublishService, validateImage, MAX_MEDIA_BYTES, type WriteAdapter } from './index.js';
// Valid 2×2 RGBA PNG generated with Sharp; chunk checksums are part of validation.
export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWOITnjwH4QZYAwAWOIKaedAoIcAAAAASUVORK5CYII=', 'base64');
const directories: string[] = [];
afterEach(async () => { for (const directory of directories.splice(0)) {
    const prefix = resolve(tmpdir()) + sep;
    if (!resolve(directory).startsWith(prefix) || !directory.includes('xpulse-media-'))
        throw new Error('Unsafe cleanup');
    await rm(directory, { recursive: true, force: true });
} });
describe('media assets', () => {
    it('checks signatures, full decoding, declared MIME and size', async () => {
        await expect(validateImage(png, 'image/png')).resolves.toBe('image/png');
        await expect(validateImage(png, 'image/jpeg')).rejects.toThrow();
        await expect(validateImage(png.subarray(0, 33), 'image/png')).rejects.toThrow();
        await expect(validateImage(Buffer.from([255, 216, 255, 217]), 'image/jpeg')).rejects.toThrow();
        await expect(validateImage(Buffer.from('RIFF0000WEBPVP8 '), 'image/webp')).rejects.toThrow();
        await expect(validateImage(Buffer.alloc(MAX_MEDIA_BYTES + 1), 'image/png')).rejects.toMatchObject({ code: 'MEDIA_TOO_LARGE' });
        const forged = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAAAAAAAAAAAUlEQVQAAAAAAAAAAABJRU5EAAAAAA==', 'base64');
        await expect(validateImage(forged, 'image/png')).rejects.toMatchObject({ code: 'INVALID_MEDIA_TYPE' });
    });
    it('rejects a structurally complete PNG whose IDAT checksum is corrupt', async () => {
        const invalid = Buffer.from(png);
        let offset = 8;
        let changed = false;
        while (offset + 12 <= invalid.length) {
            const length = invalid.readUInt32BE(offset);
            if (invalid.toString('ascii', offset + 4, offset + 8) === 'IDAT') {
                invalid[offset + 8 + length] = invalid[offset + 8 + length]! ^ 1;
                changed = true;
                break;
            }
            offset += length + 12;
        }
        expect(changed).toBe(true);
        await expect(validateImage(invalid, 'image/png')).rejects.toMatchObject({ code: 'INVALID_MEDIA_TYPE' });
    });
    it('stores random IDs durably, versions ALT, and protects referenced files', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'xpulse-media-'));
        directories.push(directory);
        let referenced = false;
        const cache = new MemoryCache();
        const store = new FilesystemMediaStore({ directory, cache, isReferenced: async () => referenced });
        const asset = await store.create('mock', png, 'image/png');
        expect(asset.id).toMatch(/^[0-9a-f-]{36}$/);
        const restored = new FilesystemMediaStore({ directory, cache, isReferenced: async () => referenced });
        expect((await restored.content('mock', asset.id)).data).toEqual(png);
        await expect(restored.get('live', asset.id)).rejects.toMatchObject({ code: 'MEDIA_NOT_FOUND' });
        await expect(restored.get('mock', '../../passwd')).rejects.toMatchObject({ code: 'INVALID_MEDIA_ID' });
        expect((await restored.updateAlt('mock', asset.id, '一张测试图片')).version).toBe(2);
        referenced = true;
        await expect(restored.delete('mock', asset.id)).rejects.toMatchObject({ code: 'MEDIA_IN_USE' });
        expect(await restored.cleanupUnreferenced(new Date(Date.now() + 1000))).toBe(0);
        referenced = false;
        await restored.delete('mock', asset.id);
        expect(await readdir(directory)).toEqual([]);
    });
    it('coordinates deletion with held asset references', async () => {
        let referenced = false;
        const store = new MemoryMediaStore({ isReferenced: async () => referenced });
        const asset = await store.create('mock', png, 'image/png');
        let release!: () => void;
        const waiting = new Promise<void>(r => { release = r; });
        let entered!: () => void;
        const started = new Promise<void>(r => { entered = r; });
        const use = store.withAssets('mock', [asset.id], async () => { entered(); await waiting; referenced = true; });
        await started;
        const deletion = store.delete('mock', asset.id);
        release();
        await use;
        await expect(deletion).rejects.toMatchObject({ code: 'MEDIA_IN_USE' });
    });
});
function setup() { const ledger = new MemoryLedger(), cache = new MemoryCache(), tasks = new MemoryTasks(), media = new MemoryMediaStore({ cache }); const writer: WriteAdapter = { mode: 'live', textCostMicros: 15000, urlCostMicros: 200000, mediaUploadCostMicros: 1000, mediaMetadataCostMicros: 5000, uploadMedia: vi.fn().mockResolvedValue({ id: 'upstream-media' }), setMediaMetadata: vi.fn().mockResolvedValue(undefined), publish: vi.fn().mockResolvedValue({ id: 'published-main' }) }; const budget = new BudgetGuard(ledger, { monthlyLimitMicros: 1000000 }); return { ledger, cache, tasks, media, writer, budget, publish: new PublishService({ writer, cache, tasks, media, budget }) }; }
describe('media publishing', () => {
    it('resolves only internal IDs, budgets upload and ALT, then attaches upstream IDs', async () => {
        const h = setup(), asset = await h.media.create('live', png, 'image/png', 'alt');
        const input = { content: '', allowUrl: false, splitUrlToReply: false, idempotencyKey: 'image-request-0001', mediaIds: [asset.id], mediaVersions: [1] };
        expect((await h.publish.publish(input)).status).toBe('published');
        expect(h.writer.uploadMedia).toHaveBeenCalledTimes(1);
        expect(h.writer.setMediaMetadata).toHaveBeenCalledWith('upstream-media', 'alt');
        expect(h.writer.publish).toHaveBeenCalledWith('', undefined, ['upstream-media']);
        expect((await h.budget.summary()).spentMicros).toBe(21000);
        await h.media.updateAlt('live', asset.id, 'a later edit');
        await h.publish.publish(input);
        expect(h.writer.publish).toHaveBeenCalledTimes(1);
        await expect(h.publish.publish({ ...input, idempotencyKey: 'invalid-external-01', mediaIds: ['1234567890'] })).rejects.toMatchObject({ code: 'INVALID_MEDIA_ID' });
    });
    it('rejects cross-mode assets, too many attachments, and stale metadata before upstream calls', async () => {
        const h = setup(), asset = await h.media.create('live', png, 'image/png');
        await h.media.updateAlt('live', asset.id, 'new alt');
        const input = { content: 'text', allowUrl: false, splitUrlToReply: false, idempotencyKey: 'stale-version-0001', mediaIds: [asset.id], mediaVersions: [1] };
        await expect(h.publish.publish(input)).rejects.toMatchObject({ code: 'MEDIA_CHANGED' });
        await expect(h.publish.publish({ ...input, mediaIds: Array(5).fill(asset.id) })).rejects.toMatchObject({ code: 'INVALID_MEDIA' });
        expect(h.writer.uploadMedia).not.toHaveBeenCalled();
        expect((await h.budget.summary()).spentMicros).toBe(0);
    });
    it('allows explicit safe upload retries but never repeats an uncertain main post', async () => {
        const h = setup(), asset = await h.media.create('live', png, 'image/png');
        vi.mocked(h.writer.uploadMedia!).mockRejectedValueOnce(new Error('upload response lost'));
        const input = { content: 'with image', allowUrl: false, splitUrlToReply: false, idempotencyKey: 'safe-upload-retry-01', mediaIds: [asset.id], mediaVersions: [1] };
        expect((await h.publish.publish(input)).status).toBe('failed');
        expect((await h.budget.summary()).spentMicros).toBe(1000);
        await h.publish.publish(input);
        expect(h.writer.uploadMedia).toHaveBeenCalledTimes(1);
        expect((await h.publish.retrySafe(input)).status).toBe('published');
        expect(h.writer.publish).toHaveBeenCalledTimes(1);
        vi.mocked(h.writer.publish).mockRejectedValueOnce(new Error('main response lost'));
        const other = { ...input, idempotencyKey: 'uncertain-main-0001' };
        expect((await h.publish.publish(other)).status).toBe('uncertain');
        await h.publish.retrySafe(other);
        expect(h.writer.publish).toHaveBeenCalledTimes(2);
    });
    it('does not reserve fees when credential checks fail before network access', async () => {
        const h = setup();
        h.writer.ensureReady = vi.fn().mockRejectedValue(new DomainError('CREDENTIALS_UNAVAILABLE', 503, 'not configured'));
        await expect(h.publish.publish({ content: 'hello', idempotencyKey: 'no-credentials-0001', allowUrl: false, splitUrlToReply: false })).rejects.toMatchObject({ code: 'CREDENTIALS_UNAVAILABLE' });
        expect(await h.budget.records()).toEqual([]);
        expect(h.writer.publish).not.toHaveBeenCalled();
    });
    it('releases unattempted expensive URL publication after a failed media request', async () => {
        const h = setup(), asset = await h.media.create('live', png, 'image/png');
        vi.mocked(h.writer.uploadMedia!).mockRejectedValue(new Error('upload lost'));
        const task = await h.publish.publish({ content: 'image https://example.com', idempotencyKey: 'media-url-unattempted-01', allowUrl: true, splitUrlToReply: false, mediaIds: [asset.id], mediaVersions: [1] });
        expect(task.status).toBe('failed');
        expect(h.writer.publish).not.toHaveBeenCalled();
        const [record] = await h.budget.records();
        expect(record).toMatchObject({ reservedMicros: 201000, costMicros: 1000, status: 'uncertain' });
        expect((await h.budget.summary()).reservedMicros).toBe(0);
    });
    it('retains the possible request fee for every explicit rate-limit rejection', async () => {
        const h = setup();
        vi.mocked(h.writer.publish).mockRejectedValue(new DomainError('UPSTREAM_RETRY_SAFE', 429, 'rejected'));
        const input = { content: 'hello', idempotencyKey: 'rate-limited-0001', allowUrl: false, splitUrlToReply: false };
        expect((await h.publish.publish(input)).status).toBe('failed');
        expect((await h.publish.retrySafe(input)).status).toBe('failed');
        expect((await h.budget.summary()).spentMicros).toBe(30000);
        h.budget.updateLimit(30000);
        await expect(h.publish.retrySafe(input)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
        expect(h.writer.publish).toHaveBeenCalledTimes(2);
    });
});
