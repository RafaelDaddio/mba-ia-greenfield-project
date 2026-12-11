import { DeleteObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import type { INestApplication } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import type { JobType, Queue } from 'bullmq';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { QUEUES } from '../src/queue/queue.constants';
import { S3_CLIENTS } from '../src/storage/storage.constants';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { Video } from '../src/videos/entities/video.entity';
import { createVideosTestApp, registerConfirmAndLogin } from './helpers/videos';

const BUCKET = process.env.S3_BUCKET ?? 'streamtube';
const RETAINED_JOB_STATES: JobType[] = [
  'waiting',
  'active',
  'delayed',
  'prioritized',
  'completed',
  'failed',
];

describe('videos-upload-complete', () => {
  let app: INestApplication<App>;
  let restoreEnv: () => void;
  let dataSource: DataSource;
  let storage: StorageService;
  let s3: S3Client;
  let queue: Queue;
  let ownerToken: string;
  let otherToken: string;
  const openUploads: { key: string; uploadId: string }[] = [];
  const createdObjects: string[] = [];
  const enqueuedJobs: string[] = [];

  beforeAll(async () => {
    ({ app, restoreEnv } = await createVideosTestApp());
    dataSource = app.get(DataSource);
    storage = app.get(StorageService);
    s3 = app.get(S3_CLIENTS.INTERNAL);
    queue = app.get(getQueueToken(QUEUES.VIDEO_PROCESSING));
  });

  afterAll(async () => {
    for (const { key, uploadId } of openUploads) {
      await storage.abortMultipartUpload(key, uploadId);
    }
    for (const key of createdObjects) {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
    }
    for (const jobId of enqueuedJobs) {
      await queue.remove(jobId);
    }
    await app.close();
    restoreEnv();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    ownerToken = await registerConfirmAndLogin(app, 'owner@example.com');
    otherToken = await registerConfirmAndLogin(app, 'other@example.com');
  });

  const server = () => app.getHttpServer();

  async function createDraft(sizeBytes: number): Promise<Video> {
    const res = await request(server())
      .post('/videos')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        file_name: 'clip.mp4',
        size_bytes: sizeBytes,
        content_type: 'video/mp4',
      })
      .expect(201);
    const video = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ public_id: res.body.public_id });
    openUploads.push({ key: video.storage_key, uploadId: video.upload_id! });
    return video;
  }

  async function uploadPart(
    video: Video,
    partNumber: number,
    bytes: number,
  ): Promise<void> {
    const signed = await request(server())
      .post(`/videos/${video.public_id}/upload/parts`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ part_numbers: [partNumber] })
      .expect(200);
    const put = await fetch(signed.body.parts[0].url, {
      method: 'PUT',
      body: new Uint8Array(bytes),
    });
    expect(put.status).toBe(200);
  }

  const complete = (video: Video, token: string | null = ownerToken) => {
    const req = request(server()).post(
      `/videos/${video.public_id}/upload/complete`,
    );
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req.send();
  };

  const trackCompleted = (video: Video) => {
    createdObjects.push(video.storage_key);
    enqueuedJobs.push(video.id);
  };

  const statusOf = async (video: Video): Promise<string> => {
    const res = await request(server())
      .get(`/videos/${video.public_id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    return res.body.status as string;
  };

  // 1. POST /videos/{public_id}/upload/complete

  it('conclui-upload-e-enfileira-processamento', async () => {
    const video = await createDraft(1000);
    await uploadPart(video, 1, 1000);

    const res = await complete(video).expect(202);
    trackCompleted(video);

    expect(res.body).toMatchObject({
      status: 'processing',
      public_id: video.public_id,
    });

    const head = await s3.send(
      new HeadObjectCommand({ Bucket: BUCKET, Key: video.storage_key }),
    );
    expect(video.storage_key).toBe(`videos/${video.id}/original`);
    expect(head.ContentLength).toBe(1000);
    const row = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(row.upload_id).toBeNull();

    const job = await queue.getJob(video.id);
    expect(job).toBeDefined();
    expect(job!.name).toBe('process-video');
    expect(job!.data).toEqual({ videoId: video.id });
  });

  it('parte-faltando-mantem-rascunho', async () => {
    const video = await createDraft(67108865);
    await uploadPart(video, 2, 1);

    const res = await complete(video).expect(409);

    expect(res.body.error).toBe('UPLOAD_INCOMPLETE');
    await expect(statusOf(video)).resolves.toBe('draft');
    await expect(queue.getJob(video.id)).resolves.toBeUndefined();
  });

  it('soma-de-tamanhos-divergente-mantem-rascunho', async () => {
    const video = await createDraft(1000);
    await uploadPart(video, 1, 999);

    const res = await complete(video).expect(409);

    expect(res.body.error).toBe('UPLOAD_SIZE_MISMATCH');
    await expect(statusOf(video)).resolves.toBe('draft');
  });

  it('segunda-conclusao-rejeitada-sem-novo-job', async () => {
    const video = await createDraft(1000);
    await uploadPart(video, 1, 1000);
    await complete(video).expect(202);
    trackCompleted(video);

    const res = await complete(video).expect(409);

    expect(res.body.error).toBe('VIDEO_NOT_IN_DRAFT');
    const jobs = await queue.getJobs(RETAINED_JOB_STATES);
    const forVideo = jobs.filter(
      (job) =>
        job?.name === 'process-video' &&
        (job.data as { videoId: string }).videoId === video.id,
    );
    expect(forVideo).toHaveLength(1);
  });

  it('outro-usuario-recebe-404', async () => {
    const video = await createDraft(1000);
    await uploadPart(video, 1, 1000);

    const res = await complete(video, otherToken).expect(404);

    expect(res.body.error).toBe('VIDEO_NOT_FOUND');
    await expect(statusOf(video)).resolves.toBe('draft');
    await complete(video, null).expect(401);
  });
});
