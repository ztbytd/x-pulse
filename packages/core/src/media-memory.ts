import { randomUUID } from 'node:crypto';
import { DomainError } from './errors.js';
import { MemoryCache } from './memory.js';
import { assertMediaId, assertMediaIds, validateImage, type MediaAsset, type MediaStore } from './media.js';
import type { CacheStore, Mode } from './types.js';
export class MemoryMediaStore implements MediaStore {
    private readonly assets = new Map<string, {
        asset: MediaAsset;
        data: Uint8Array;
    }>();
    private readonly cache: CacheStore;
    constructor(private readonly options: {
        cache?: CacheStore;
        isReferenced?: (mode: Mode, id: string) => Promise<boolean>;
    } = {}) { this.cache = options.cache ?? new MemoryCache(); }
    async create(mode: Mode, data: Uint8Array, mimeType: string, alt = '') { const mime = await validateImage(data, mimeType); if ([...alt].length > 1000)
        throw new DomainError('INVALID_MEDIA_ALT', 422, '图片替代文本最多1000字符。'); const at = new Date().toISOString(); const asset: MediaAsset = { id: randomUUID(), mode, mimeType: mime, size: data.byteLength, alt, version: 1, createdAt: at, updatedAt: at }; this.assets.set(asset.id, { asset: structuredClone(asset), data: Uint8Array.from(data) }); return asset; }
    async get(mode: Mode, id: string) { assertMediaId(id); const value = this.assets.get(id); if (!value || value.asset.mode !== mode)
        throw new DomainError('MEDIA_NOT_FOUND', 404, '图片不存在或不属于当前运行模式。'); return structuredClone(value.asset); }
    async content(mode: Mode, id: string) { const asset = await this.get(mode, id); return { asset, data: Uint8Array.from(this.assets.get(id)!.data) }; }
    async updateAlt(mode: Mode, id: string, alt: string) { if ([...alt].length > 1000)
        throw new DomainError('INVALID_MEDIA_ALT', 422, '图片替代文本最多1000字符。'); return this.cache.withLock(`media:${id}`, async () => { const asset = await this.get(mode, id); if (asset.alt !== alt) {
        asset.alt = alt;
        asset.version++;
        asset.updatedAt = new Date().toISOString();
        this.assets.get(id)!.asset = structuredClone(asset);
    } return asset; }); }
    async delete(mode: Mode, id: string) { return this.cache.withLock(`media:${id}`, async () => { await this.get(mode, id); if (await this.options.isReferenced?.(mode, id))
        throw new DomainError('MEDIA_IN_USE', 409, '图片已被引用，不能删除。'); this.assets.delete(id); }); }
    async withAssets<T>(mode: Mode, ids: string[], fn: (assets: MediaAsset[]) => Promise<T>): Promise<T> { assertMediaIds(ids); const sorted = [...ids].sort(); const run = async (i: number): Promise<T> => i === sorted.length ? fn(await Promise.all(ids.map(id => this.get(mode, id)))) : this.cache.withLock(`media:${sorted[i]!}`, () => run(i + 1)); return run(0); }
}
