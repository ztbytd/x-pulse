import type { FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import { z } from 'zod';
import { DomainError, MAX_MEDIA_BYTES, type MediaAsset, type MediaStore, type Mode } from '@x-pulse/core';
function view(asset: MediaAsset) { return { ...asset, previewUrl: `/api/backend/v1/media/${asset.id}/content` }; }
function mediaId(value: unknown) { const parsed = z.object({ id: z.string().uuid() }).safeParse(value); if (!parsed.success)
    throw new DomainError('VALIDATION_ERROR', 400, '媒体标识无效。'); return parsed.data.id; }
export function registerMediaRoutes(app: FastifyInstance, options: {
    media: MediaStore;
    mode: Mode;
}) {
    app.register(multipart, { limits: { fileSize: MAX_MEDIA_BYTES, files: 1, fields: 0, parts: 1 } });
    app.post('/api/v1/media/upload', { bodyLimit: MAX_MEDIA_BYTES + 1024 * 64 }, async (request, reply) => {
        const file = await request.file();
        if (!file)
            throw new DomainError('MEDIA_REQUIRED', 400, '请选择一张图片。');
        const data = await file.toBuffer();
        if (file.file.truncated)
            throw new DomainError('MEDIA_TOO_LARGE', 413, '单张图片不能超过 5 MB。');
        const media = await options.media.create(options.mode, data, file.mimetype);
        return reply.code(201).send({ media: view(media), mode: options.mode });
    });
    app.get('/api/v1/media/:id', async (request) => {
        const id = mediaId(request.params);
        return { media: view(await options.media.get(options.mode, id)), mode: options.mode };
    });
    app.get('/api/v1/media/:id/content', async (request, reply) => {
        const id = mediaId(request.params);
        const { asset, data } = await options.media.content(options.mode, id);
        return reply.header('Cache-Control', 'private, no-store').header('X-Content-Type-Options', 'nosniff').header('Content-Disposition', 'inline').type(asset.mimeType).send(Buffer.from(data));
    });
    app.put('/api/v1/media/:id', async (request) => {
        const parsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
        const body = z.object({ alt: z.string().max(1000) }).strict().safeParse(request.body);
        if (!parsed.success || !body.success)
            throw new DomainError('VALIDATION_ERROR', 400, '媒体标识或替代文本格式无效。');
        return { media: view(await options.media.updateAlt(options.mode, parsed.data.id, body.data.alt)), mode: options.mode };
    });
    app.delete('/api/v1/media/:id', async (request, reply) => {
        const parsed = z.object({ id: z.string().uuid() }).safeParse(request.params);
        if (!parsed.success)
            throw new DomainError('VALIDATION_ERROR', 400, '媒体标识无效。');
        await options.media.delete(options.mode, parsed.data.id);
        return reply.code(204).send();
    });
}
