import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { DomainError, MemoryMediaStore, MAX_MEDIA_BYTES } from '@x-pulse/core';
import { registerMediaRoutes } from './media-routes.js';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWOITnjwH4QZYAwAWOIKaedAoIcAAAAASUVORK5CYII=', 'base64');
function upload(data: Buffer, mime = 'image/png') { const boundary = 'xpulse-boundary'; return { headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="../../evil.png"\r\nContent-Type: ${mime}\r\n\r\n`), data, Buffer.from(`\r\n--${boundary}--\r\n`)]) }; }
function app() { const instance = Fastify(); instance.setErrorHandler((error, _, reply) => { const status = error instanceof DomainError ? error.statusCode : typeof error === 'object' && error !== null && 'statusCode' in error ? Number(error.statusCode) : 500; return reply.code(status).send({ error: { code: error instanceof DomainError ? error.code : 'REQUEST_ERROR' } }); }); registerMediaRoutes(instance, { media: new MemoryMediaStore(), mode: 'mock' }); return instance; }
describe('media HTTP contract', () => {
    it('uploads one image with an internal ID and serves authenticated-route preview bytes', async () => { const api = app(); try {
        const created = await api.inject({ method: 'POST', url: '/api/v1/media/upload', ...upload(png) });
        expect(created.statusCode).toBe(201);
        const asset = created.json().media;
        expect(asset.id).toMatch(/^[0-9a-f-]{36}$/);
        expect(asset).not.toHaveProperty('filename');
        const content = await api.inject({ method: 'GET', url: `/api/v1/media/${asset.id}/content` });
        expect(content.headers['content-type']).toContain('image/png');
        expect(content.rawPayload).toEqual(png);
        expect((await api.inject({ method: 'PUT', url: `/api/v1/media/${asset.id}`, payload: { alt: 'a small image' } })).json().media.version).toBe(2);
        expect((await api.inject({ method: 'DELETE', url: `/api/v1/media/${asset.id}` })).statusCode).toBe(204);
    }
    finally {
        await api.close();
    } });
    it('rejects MIME spoofing, truncated images, oversized files, and invalid IDs', async () => { const api = app(); try {
        expect((await api.inject({ method: 'POST', url: '/api/v1/media/upload', ...upload(png, 'image/jpeg') })).statusCode).toBe(415);
        expect((await api.inject({ method: 'POST', url: '/api/v1/media/upload', ...upload(png.subarray(0, 33)) })).statusCode).toBe(415);
        expect((await api.inject({ method: 'POST', url: '/api/v1/media/upload', ...upload(Buffer.alloc(MAX_MEDIA_BYTES + 1)) })).statusCode).toBe(413);
        expect((await api.inject({ method: 'GET', url: '/api/v1/media/not-a-uuid' })).statusCode).toBe(400);
    }
    finally {
        await api.close();
    } });
});
