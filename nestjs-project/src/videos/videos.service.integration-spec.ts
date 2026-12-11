import {
  DeleteObjectCommand,
  HeadObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import type { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import { QUEUES } from '../queue/queue.constants';
import { S3_CLIENTS } from '../storage/storage.constants';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import {
  Video,
  VideoFailureReason,
  VideoStatus,
} from './entities/video.entity';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('VideosService (integration, real Postgres + MinIO + Valkey)', () => {
  const originalPublicEndpoint = process.env.S3_PUBLIC_ENDPOINT;
  let module: TestingModule;
  let dataSource: DataSource;
  let videosService: VideosService;
  let storageService: StorageService;
  let s3: S3Client;
  let processingQueue: Queue;
  const openUploads: { key: string; uploadId: string }[] = [];
  const createdObjects: string[] = [];
  const enqueuedJobs: string[] = [];

  beforeAll(async () => {
    // Part URLs are signed for S3_PUBLIC_ENDPOINT, unreachable inside Docker.
    process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT;
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, queueConfig],
        }),
        TypeOrmModule.forRoot({
          ...createTestDataSource(ALL_ENTITIES).options,
          synchronize: false,
        }),
        VideosModule,
      ],
    }).compile();
    dataSource = module.get(DataSource);
    videosService = module.get(VideosService);
    storageService = module.get(StorageService);
    s3 = module.get(S3_CLIENTS.INTERNAL);
    processingQueue = module.get(getQueueToken(QUEUES.VIDEO_PROCESSING));
  });

  afterAll(async () => {
    for (const { key, uploadId } of openUploads) {
      await storageService.abortMultipartUpload(key, uploadId);
    }
    for (const key of createdObjects) {
      await s3.send(
        new DeleteObjectCommand({
          Bucket: process.env.S3_BUCKET ?? 'streamtube',
          Key: key,
        }),
      );
    }
    for (const jobId of enqueuedJobs) {
      await processingQueue.remove(jobId);
    }
    await module.close();
    process.env.S3_PUBLIC_ENDPOINT = originalPublicEndpoint;
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  async function createUserWithChannel(): Promise<{
    user: User;
    channel: Channel;
  }> {
    const user = await dataSource.getRepository(User).save({
      email: `videos_svc_${randomUUID()}@example.com`,
      password: 'hashed',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'Owner',
      nickname: `owner_${randomUUID().slice(0, 8)}`,
      user_id: user.id,
    });
    return { user, channel };
  }

  describe('createDraft', () => {
    it("stores a draft in the user's channel with an open multipart upload", async () => {
      const { user, channel } = await createUserWithChannel();
      await createUserWithChannel();

      const { video } = await videosService.createDraft(user.id, {
        file_name: 'aula.mp4',
        size_bytes: 150000000,
        content_type: 'video/mp4',
      });
      openUploads.push({ key: video.storage_key, uploadId: video.upload_id! });

      const row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ public_id: video.public_id });
      expect(row).toMatchObject({
        channel_id: channel.id,
        status: VideoStatus.DRAFT,
        title: 'aula',
        size_bytes: 150000000,
        storage_key: `videos/${row.id}/original`,
      });
      expect(row.upload_id).toEqual(expect.any(String));

      await expect(
        storageService.listParts(row.storage_key, row.upload_id!),
      ).resolves.toEqual([]);
    });
  });

  describe('findOwnedByPublicId', () => {
    async function insertVideo(channelId: string): Promise<Video> {
      return dataSource.getRepository(Video).save({
        channel_id: channelId,
        public_id: randomUUID().slice(0, 11),
        title: 'aula',
        status: VideoStatus.DRAFT,
        original_filename: 'aula.mp4',
        content_type: 'video/mp4',
        size_bytes: 1000,
        storage_key: `videos/${randomUUID()}/original`,
        upload_id: 'upload-id',
      });
    }

    it("returns the caller's own video", async () => {
      const { user, channel } = await createUserWithChannel();
      const video = await insertVideo(channel.id);

      const found = await videosService.findOwnedByPublicId(
        user.id,
        video.public_id,
      );

      expect(found.id).toBe(video.id);
    });

    it('reports VIDEO_NOT_FOUND for a video of another channel', async () => {
      const { user } = await createUserWithChannel();
      const other = await createUserWithChannel();
      const video = await insertVideo(other.channel.id);

      await expect(
        videosService.findOwnedByPublicId(user.id, video.public_id),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it('reports VIDEO_NOT_FOUND for an unknown public_id', async () => {
      const { user } = await createUserWithChannel();

      await expect(
        videosService.findOwnedByPublicId(user.id, 'AAAAAAAAAAA'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });
  });

  describe('completeUpload', () => {
    it('closes the upload in storage, moves the video to processing and enqueues process-video', async () => {
      const { user } = await createUserWithChannel();
      const { video } = await videosService.createDraft(user.id, {
        file_name: 'clip.mp4',
        size_bytes: 1000,
        content_type: 'video/mp4',
      });
      const {
        parts: [{ url }],
      } = await videosService.signUploadParts(user.id, video.public_id, [1]);
      const put = await fetch(url, {
        method: 'PUT',
        body: new Uint8Array(1000),
      });
      expect(put.status).toBe(200);

      const completed = await videosService.completeUpload(
        user.id,
        video.public_id,
      );
      createdObjects.push(video.storage_key);
      enqueuedJobs.push(video.id);

      expect(completed).toMatchObject({
        id: video.id,
        status: VideoStatus.PROCESSING,
        upload_id: null,
      });
      const head = await s3.send(
        new HeadObjectCommand({
          Bucket: process.env.S3_BUCKET ?? 'streamtube',
          Key: video.storage_key,
        }),
      );
      expect(head.ContentLength).toBe(1000);

      const job = await processingQueue.getJob(video.id);
      expect(job).toBeDefined();
      expect(job!.name).toBe('process-video');
      expect(job!.data).toEqual({ videoId: video.id });
    });
  });

  describe('listOwn', () => {
    const STATUSES = [
      VideoStatus.DRAFT,
      VideoStatus.PROCESSING,
      VideoStatus.READY,
      VideoStatus.FAILED,
    ];
    const BASE_TIME = Date.parse('2026-01-01T00:00:00Z');

    async function seedVideos(channelId: string, count: number): Promise<void> {
      const rows = Array.from({ length: count }, (_, i) => {
        const status = STATUSES[i % STATUSES.length];
        return {
          channel_id: channelId,
          public_id: randomUUID().slice(0, 11),
          title: `video ${i}`,
          status,
          failure_reason:
            status === VideoStatus.FAILED
              ? VideoFailureReason.UPLOAD_EXPIRED
              : null,
          original_filename: `video-${i}.mp4`,
          content_type: 'video/mp4',
          size_bytes: 1000,
          storage_key: `videos/${randomUUID()}/original`,
          created_at: new Date(BASE_TIME + i * 60_000),
        };
      });
      await dataSource.getRepository(Video).insert(rows);
    }

    it('returns only the caller channel videos, newest first, in every status', async () => {
      const { user, channel } = await createUserWithChannel();
      const other = await createUserWithChannel();
      await seedVideos(channel.id, 6);
      await seedVideos(other.channel.id, 3);

      const { videos, total } = await videosService.listOwn(user.id, 1, 20);

      expect(total).toBe(6);
      expect(videos.map((v) => v.title)).toEqual([
        'video 5',
        'video 4',
        'video 3',
        'video 2',
        'video 1',
        'video 0',
      ]);
      expect(videos.every((v) => v.channel_id === channel.id)).toBe(true);
      expect(new Set(videos.map((v) => v.status))).toEqual(new Set(STATUSES));
    });

    it('paginates with page and limit while total counts the whole channel', async () => {
      const { user, channel } = await createUserWithChannel();
      await seedVideos(channel.id, 25);

      const first = await videosService.listOwn(user.id, 1, 20);
      const second = await videosService.listOwn(user.id, 2, 20);
      const beyond = await videosService.listOwn(user.id, 4, 10);

      expect(first.videos).toHaveLength(20);
      expect(first.videos[0].title).toBe('video 24');
      expect(second.videos.map((v) => v.title)).toEqual([
        'video 4',
        'video 3',
        'video 2',
        'video 1',
        'video 0',
      ]);
      expect(beyond.videos).toEqual([]);
      expect([first.total, second.total, beyond.total]).toEqual([25, 25, 25]);
    });

    it('returns an empty page for a channel without videos', async () => {
      const { user } = await createUserWithChannel();
      const other = await createUserWithChannel();
      await seedVideos(other.channel.id, 2);

      await expect(videosService.listOwn(user.id, 1, 20)).resolves.toEqual({
        videos: [],
        total: 0,
      });
    });
  });
});
