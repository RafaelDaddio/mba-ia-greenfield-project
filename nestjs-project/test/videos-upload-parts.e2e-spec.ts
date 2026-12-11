import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import { createVideosTestApp, registerConfirmAndLogin } from './helpers/videos';

const PART_BYTES = 1024;

describe('videos-upload-parts', () => {
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let dataSource: DataSource;
  let storage: StorageService;
  let ownerToken: string;
  let otherToken: string;
  let publicId: string;
  const openUploads: { key: string; uploadId: string }[] = [];

  beforeAll(async () => {
    ({ app, restoreEnv } = await createVideosTestApp());
    dataSource = app.get(DataSource);
    storage = app.get(StorageService);
  });

  afterAll(async () => {
    for (const { key, uploadId } of openUploads) {
      await storage.abortMultipartUpload(key, uploadId);
    }
    await app.close();
    restoreEnv();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    ownerToken = await registerConfirmAndLogin(app, 'owner@example.com');
    otherToken = await registerConfirmAndLogin(app, 'other@example.com');

    const created = await request(app.getHttpServer())
      .post('/videos')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        file_name: 'aula.mp4',
        size_bytes: 150000000,
        content_type: 'video/mp4',
      })
      .expect(201);
    expect(created.body.upload.part_count).toBe(3);
    publicId = created.body.public_id;

    const video = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ public_id: publicId });
    openUploads.push({ key: video.storage_key, uploadId: video.upload_id! });
  });

  const signParts = (
    body: object,
    token: string | null = ownerToken,
    id = publicId,
  ) => {
    const req = request(app.getHttpServer()).post(`/videos/${id}/upload/parts`);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req.send(body);
  };

  // 1. POST /videos/{public_id}/upload/parts

  it('assina-lote-de-partes-aceitas-pelo-storage', async () => {
    const res = await signParts({ part_numbers: [1, 2] }).expect(200);

    expect(res.body.expires_in_seconds).toBe(3600);
    expect(res.body.parts).toHaveLength(2);
    expect(
      res.body.parts.map((p: { part_number: number }) => p.part_number),
    ).toEqual([1, 2]);

    for (const part of res.body.parts as { url: string }[]) {
      expect(part.url).toEqual(expect.any(String));
      expect(new URL(part.url).searchParams.get('X-Amz-Expires')).toBe('3600');

      const put = await fetch(part.url, {
        method: 'PUT',
        body: new Uint8Array(PART_BYTES),
      });
      expect(put.status).toBe(200);
      expect(put.headers.get('etag')).toEqual(expect.any(String));
    }
  });

  it('outro-usuario-recebe-404', async () => {
    const foreign = await signParts({ part_numbers: [1] }, otherToken).expect(
      404,
    );
    expect(foreign.body.error).toBe('VIDEO_NOT_FOUND');

    const unknown = await signParts(
      { part_numbers: [1] },
      ownerToken,
      'AAAAAAAAAAA',
    ).expect(404);
    expect(unknown.body).toEqual(foreign.body);
  });

  it('parte-acima-do-part-count', async () => {
    const res = await signParts({ part_numbers: [4] }).expect(400);

    expect(res.body.error).toBe('PART_NUMBER_OUT_OF_RANGE');
  });

  it('video-fora-de-draft', async () => {
    await dataSource
      .getRepository(Video)
      .update({ public_id: publicId }, { status: VideoStatus.PROCESSING });

    const res = await signParts({ part_numbers: [1] }).expect(409);

    expect(res.body.error).toBe('VIDEO_NOT_IN_DRAFT');
  });

  it('valida-lista-de-partes', async () => {
    const invalidBodies = [
      { part_numbers: [] },
      { part_numbers: Array.from({ length: 101 }, (_, i) => i + 1) },
      { part_numbers: [1, 1] },
      { part_numbers: [0] },
    ];
    for (const body of invalidBodies) {
      const res = await signParts(body).expect(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    }

    await signParts({ part_numbers: [1] }, null).expect(401);
  });
});
