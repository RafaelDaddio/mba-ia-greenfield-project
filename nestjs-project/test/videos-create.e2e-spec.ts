import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { Channel } from '../src/channels/entities/channel.entity';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { User } from '../src/users/entities/user.entity';
import { Video } from '../src/videos/entities/video.entity';
import { createVideosTestApp, registerConfirmAndLogin } from './helpers/videos';

const INTERNAL_FIELDS = [
  'id',
  'channel_id',
  'storage_key',
  'thumbnail_key',
  'upload_id',
];

describe('videos-create', () => {
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let dataSource: DataSource;
  let storage: StorageService;
  let accessToken: string;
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
    accessToken = await registerConfirmAndLogin(app, 'creator@example.com');
  });

  const createVideo = (body: object) =>
    request(app.getHttpServer())
      .post('/videos')
      .set('Authorization', `Bearer ${accessToken}`)
      .send(body);

  const trackUpload = async (publicId: string): Promise<Video> => {
    const video = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ public_id: publicId });
    openUploads.push({ key: video.storage_key, uploadId: video.upload_id! });
    return video;
  };

  const countVideos = () => dataSource.getRepository(Video).count();

  // 1. POST /videos

  it('cria-rascunho-e-inicia-multipart', async () => {
    const res = await createVideo({
      file_name: 'aula.mp4',
      size_bytes: 150000000,
      content_type: 'video/mp4',
    }).expect(201);

    expect(res.body).toMatchObject({
      status: 'draft',
      title: 'aula',
      original_filename: 'aula.mp4',
      content_type: 'video/mp4',
      size_bytes: 150000000,
      failure_reason: null,
      duration_seconds: null,
      stream_url: null,
      download_url: null,
      thumbnail_url: null,
      upload: { part_size_bytes: 67108864, part_count: 3 },
    });
    expect(res.body.public_id).toMatch(/^[A-Za-z0-9_-]{11}$/);
    for (const field of INTERNAL_FIELDS) {
      expect(res.body).not.toHaveProperty(field);
    }

    const video = await trackUpload(res.body.public_id);
    const user = await dataSource
      .getRepository(User)
      .findOneByOrFail({ email: 'creator@example.com' });
    const channel = await dataSource
      .getRepository(Channel)
      .findOneByOrFail({ user_id: user.id });
    expect(video.channel_id).toBe(channel.id);
    expect(video.upload_id).not.toBeNull();
    expect(video.storage_key).toBe(`videos/${video.id}/original`);

    await expect(
      storage.listParts(video.storage_key, video.upload_id!),
    ).resolves.toEqual([]);
  });

  it('titulo-informado-prevalece', async () => {
    const res = await createVideo({
      file_name: 'aula.mp4',
      size_bytes: 1000,
      content_type: 'video/mp4',
      title: 'Minha aula',
    }).expect(201);
    await trackUpload(res.body.public_id);

    expect(res.body.title).toBe('Minha aula');
    expect(res.body.upload.part_count).toBe(1);
  });

  it('rejeita-content-type-que-nao-e-video', async () => {
    const res = await createVideo({
      file_name: 'foto.png',
      size_bytes: 1000,
      content_type: 'image/png',
    }).expect(400);

    expect(res.body).toEqual({
      statusCode: 400,
      error: 'UNSUPPORTED_CONTENT_TYPE',
      message: expect.any(String),
    });
    await expect(countVideos()).resolves.toBe(0);
  });

  it('rejeita-tamanho-acima-de-10-gib', async () => {
    const tooLarge = await createVideo({
      file_name: 'grande.mp4',
      size_bytes: 10737418241,
      content_type: 'video/mp4',
    }).expect(400);
    expect(tooLarge.body.error).toBe('VIDEO_TOO_LARGE');

    const limit = await createVideo({
      file_name: 'grande.mp4',
      size_bytes: 10737418240,
      content_type: 'video/mp4',
    }).expect(201);
    await trackUpload(limit.body.public_id);
    expect(limit.body.upload.part_count).toBe(160);
  });

  it('valida-corpo-da-requisicao', async () => {
    const missing = await createVideo({
      size_bytes: 1000,
      content_type: 'video/mp4',
    }).expect(400);
    expect(missing.body.error).toBe('VALIDATION_ERROR');

    const unknown = await createVideo({
      file_name: 'aula.mp4',
      size_bytes: 1000,
      content_type: 'video/mp4',
      foo: 'bar',
    }).expect(400);
    expect(unknown.body.error).toBe('VALIDATION_ERROR');
    await expect(countVideos()).resolves.toBe(0);
  });

  it('exige-autenticacao', async () => {
    await request(app.getHttpServer())
      .post('/videos')
      .send({
        file_name: 'aula.mp4',
        size_bytes: 1000,
        content_type: 'video/mp4',
      })
      .expect(401);

    await expect(countVideos()).resolves.toBe(0);
  });
});
