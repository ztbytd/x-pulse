import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, unlink, stat, readdir } from 'node:fs/promises';
import { resolve, join, sep } from 'node:path';
import { DomainError } from './errors.js';
import type { CacheStore, Mode } from './types.js';
import sharp from 'sharp';
export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';
export interface MediaAsset {
    id: string;
    mode: Mode;
    mimeType: ImageMime;
    size: number;
    alt: string;
    version: number;
    createdAt: string;
    updatedAt: string;
}
export interface MediaStore {
    create(mode: Mode, data: Uint8Array, mimeType: string, alt?: string): Promise<MediaAsset>;
    get(mode: Mode, id: string): Promise<MediaAsset>;
    content(mode: Mode, id: string): Promise<{
        asset: MediaAsset;
        data: Uint8Array;
    }>;
    updateAlt(mode: Mode, id: string, alt: string): Promise<MediaAsset>;
    delete(mode: Mode, id: string): Promise<void>;
    withAssets<T>(mode: Mode, ids: string[], fn: (assets: MediaAsset[]) => Promise<T>): Promise<T>;
    cleanupUnreferenced?(cutoff: Date): Promise<number>;
}
export function assertMediaId(id: string): void {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))
        throw new DomainError('INVALID_MEDIA_ID', 422, '媒体标识无效。');
}
export function assertMediaIds(ids: string[]): void {
    if (!Array.isArray(ids) || ids.length > 4 || new Set(ids).size !== ids.length)
        throw new DomainError('INVALID_MEDIA', 422, '每条帖子最多附带四张不同图片。');
    ids.forEach(assertMediaId);
}
function completePng(bytes: Buffer): boolean {
    if (bytes.length < 57 || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR' || bytes.readUInt32BE(16) === 0 || bytes.readUInt32BE(20) === 0)
        return false;
    let offset = 8, sawImage = false;
    while (offset + 12 <= bytes.length) {
        const length = bytes.readUInt32BE(offset), end = offset + 12 + length;
        if (end > bytes.length)
            return false;
        const type = bytes.toString('ascii', offset + 4, offset + 8);
        if (type === 'IDAT' && length > 0)
            sawImage = true;
        if (type === 'IEND')
            return length === 0 && sawImage && end === bytes.length;
        offset = end;
    }
    return false;
}
function completeJpeg(bytes: Buffer): boolean {
    if (bytes.length < 20 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9)
        return false;
    let offset = 2, sawFrame = false;
    while (offset + 4 <= bytes.length) {
        if (bytes[offset++] !== 0xff)
            return false;
        while (bytes[offset] === 0xff)
            offset++;
        const marker = bytes[offset++]!;
        if (marker === 0xd9)
            return false;
        if (marker >= 0xd0 && marker <= 0xd7)
            continue;
        if (offset + 2 > bytes.length)
            return false;
        const size = bytes.readUInt16BE(offset);
        if (size < 2 || offset + size > bytes.length)
            return false;
        if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
            if (size < 8 || bytes.readUInt16BE(offset + 3) === 0 || bytes.readUInt16BE(offset + 5) === 0)
                return false;
            sawFrame = true;
        }
        if (marker === 0xda)
            return sawFrame && offset + size < bytes.length - 2;
        offset += size;
    }
    return false;
}
function completeWebp(bytes: Buffer): boolean {
    if (bytes.length < 26 || bytes.readUInt32LE(4) + 8 !== bytes.length)
        return false;
    let offset = 12, sawImage = false;
    while (offset + 8 <= bytes.length) {
        const type = bytes.toString('ascii', offset, offset + 4), length = bytes.readUInt32LE(offset + 4), start = offset + 8, end = start + length;
        if (end > bytes.length)
            return false;
        if (type === 'VP8L')
            sawImage = length >= 5 && bytes[start] === 0x2f;
        else if (type === 'VP8 ')
            sawImage = length >= 10 && bytes.subarray(start + 3, start + 6).equals(Buffer.from([0x9d, 0x01, 0x2a])) && (bytes.readUInt16LE(start + 6) & 0x3fff) > 0 && (bytes.readUInt16LE(start + 8) & 0x3fff) > 0;
        offset = end + (length % 2);
    }
    return sawImage && offset === bytes.length;
}
export async function validateImage(data: Uint8Array, mimeType: string): Promise<ImageMime> {
    if (data.byteLength === 0 || data.byteLength > MAX_MEDIA_BYTES)
        throw new DomainError('MEDIA_TOO_LARGE', 413, '图片需为非空文件，且不超过 5 MB。');
    const bytes = Buffer.from(data);
    let detected: ImageMime | null = null;
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && completeJpeg(bytes))
        detected = 'image/jpeg';
    if (bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && completePng(bytes))
        detected = 'image/png';
    if (bytes.length >= 20 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' && completeWebp(bytes))
        detected = 'image/webp';
    if (!detected || detected !== mimeType)
        throw new DomainError('INVALID_MEDIA_TYPE', 415, '仅支持文件内容与类型一致的 JPG、PNG、WEBP 图片。');
    try {
        await sharp(bytes, { failOn: 'error', limitInputPixels: 40000000 }).resize(1, 1, { fit: 'inside' }).toBuffer();
    }
    catch (error) {
        if (error instanceof Error && /pixel limit/i.test(error.message))
            throw new DomainError('MEDIA_DIMENSIONS_EXCEEDED', 422, '图片像素总数不能超过 4000 万。');
        throw new DomainError('INVALID_MEDIA_TYPE', 415, '图片无法完整解码，请选择有效的 JPG、PNG、WEBP 文件。');
    }
    return detected;
}
function assertAlt(alt: string): void {
    if (typeof alt !== 'string' || [...alt].length > 1000)
        throw new DomainError('INVALID_MEDIA_ALT', 422, '图片替代文本最多 1000 个字符。');
}
type Referenced = (mode: Mode, id: string) => Promise<boolean>;
export class FilesystemMediaStore implements MediaStore {
    private readonly directory: string;
    constructor(private readonly options: {
        directory: string;
        cache: CacheStore;
        isReferenced: Referenced;
    }) { this.directory = resolve(options.directory); }
    private path(id: string, suffix: 'bin' | 'json') { assertMediaId(id); const path = join(this.directory, `${id}.${suffix}`); if (!path.startsWith(`${this.directory}${sep}`))
        throw new DomainError('INVALID_MEDIA_ID', 422, '媒体路径无效。'); return path; }
    private async save(asset: MediaAsset) {
        const destination = this.path(asset.id, 'json');
        const temporary = `${destination}.${randomUUID()}.tmp`;
        try {
            await writeFile(temporary, JSON.stringify(asset), { mode: 0o600, flag: 'wx' });
            await rename(temporary, destination);
        }
        finally {
            await unlink(temporary).catch(() => undefined);
        }
    }
    async create(mode: Mode, data: Uint8Array, mimeType: string, alt = ''): Promise<MediaAsset> {
        const validMime = await validateImage(data, mimeType);
        assertAlt(alt);
        const createdAt = new Date().toISOString();
        const asset: MediaAsset = { id: randomUUID(), mode, mimeType: validMime, size: data.byteLength, alt, version: 1, createdAt, updatedAt: createdAt };
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        await writeFile(this.path(asset.id, 'bin'), data, { mode: 0o600, flag: 'wx' });
        try {
            await this.save(asset);
        }
        catch (error) {
            await unlink(this.path(asset.id, 'bin')).catch(() => undefined);
            throw error;
        }
        return structuredClone(asset);
    }
    async get(mode: Mode, id: string): Promise<MediaAsset> {
        assertMediaId(id);
        try {
            const asset = JSON.parse(await readFile(this.path(id, 'json'), 'utf8')) as MediaAsset;
            if (asset.id !== id || asset.mode !== mode || !['mock', 'live'].includes(asset.mode) || !['image/jpeg', 'image/png', 'image/webp'].includes(asset.mimeType) || !Number.isSafeInteger(asset.version) || typeof asset.alt !== 'string')
                throw new Error('Invalid asset');
            const file = await stat(this.path(id, 'bin'));
            if (!file.isFile() || file.size !== asset.size || file.size > MAX_MEDIA_BYTES)
                throw new Error('Invalid asset');
            return structuredClone(asset);
        }
        catch {
            throw new DomainError('MEDIA_NOT_FOUND', 404, '图片不存在或不属于当前运行模式。');
        }
    }
    async content(mode: Mode, id: string) {
        const asset = await this.get(mode, id);
        const data = await readFile(this.path(id, 'bin'));
        await validateImage(data, asset.mimeType);
        return { asset, data };
    }
    async updateAlt(mode: Mode, id: string, alt: string) {
        assertAlt(alt);
        return this.options.cache.withLock(`media:${id}`, async () => { const asset = await this.get(mode, id); if (asset.alt !== alt) {
            asset.alt = alt;
            asset.version += 1;
            asset.updatedAt = new Date().toISOString();
            await this.save(asset);
        } return asset; });
    }
    async delete(mode: Mode, id: string) {
        assertMediaId(id);
        return this.options.cache.withLock(`media:${id}`, async () => { await this.get(mode, id); if (await this.options.isReferenced(mode, id))
            throw new DomainError('MEDIA_IN_USE', 409, '此图片已被草稿、发布或排期引用，不能删除。'); await unlink(this.path(id, 'bin')); await unlink(this.path(id, 'json')); });
    }
    async withAssets<T>(mode: Mode, ids: string[], fn: (assets: MediaAsset[]) => Promise<T>): Promise<T> {
        assertMediaIds(ids);
        const sorted = [...ids].sort();
        const run = async (index: number): Promise<T> => index === sorted.length ? fn(await Promise.all(ids.map(id => this.get(mode, id)))) : this.options.cache.withLock(`media:${sorted[index]!}`, () => run(index + 1));
        return run(0);
    }
    async cleanupUnreferenced(cutoff: Date) {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        let removed = 0;
        for (const filename of await readdir(this.directory)) {
            if (!/^[0-9a-f-]+\.json$/i.test(filename))
                continue;
            const id = filename.slice(0, -5);
            try {
                assertMediaId(id);
                const raw = JSON.parse(await readFile(this.path(id, 'json'), 'utf8')) as MediaAsset;
                await this.options.cache.withLock(`media:${id}`, async () => { const asset = await this.get(raw.mode, id); if (!Number.isFinite(Date.parse(asset.updatedAt)) || Date.parse(asset.updatedAt) >= cutoff.getTime() || await this.options.isReferenced(asset.mode, id))
                    return; await unlink(this.path(id, 'bin')); await unlink(this.path(id, 'json')); removed++; });
            }
            catch { /* Keep referenced, corrupt or concurrently changed files for explicit inspection. */ }
        }
        return removed;
    }
}
