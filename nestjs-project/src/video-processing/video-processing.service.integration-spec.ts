import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UnrecoverableError } from 'bullmq';
import { spawnSync } from 'child_process';
import { randomUUID } from 'crypto';
import { DataSource, type Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import storageConfig from '../config/storage.config';
import { MediaModule } from '../media/media.module';
import { S3_CLIENTS } from '../storage/storage.constants';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import {
  generateInvalidFixture,
  generateVideoFixture,
} from '../test/video-fixtures';
import { User } from '../users/entities/user.entity';
import {
  Video,
  VideoFailureReason,
  VideoStatus,
} from '../videos/entities/video.entity';
import { thumbnailKey } from './video-processing.constants';
import { VideoProcessingService } from './video-processing.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const JPEG_MAGIC = Buffer.from([0xff, 0xd8]);

describe('VideoProcessingService (integration, real Postgres + MinIO + ffmpeg)', () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let service: VideoProcessingService;
  let storage: StorageService;
  let s3: S3Client;
  let withAudio: Buffer;
  let videoOnly: Buffer;
  const createdKeys: string[] = [];
  const bucket = () => process.env.S3_BUCKET ?? 'streamtube';

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        TypeOrmModule.forRoot({
          ...createTestDataSource(ALL_ENTITIES).options,
          synchronize: false,
        }),
        TypeOrmModule.forFeature([Video]),
        StorageModule,
        MediaModule,
      ],
      providers: [VideoProcessingService],
    }).compile();
    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
    service = module.get(VideoProcessingService);
    storage = module.get(StorageService);
    s3 = module.get(S3_CLIENTS.INTERNAL);

    withAudio = await generateVideoFixture({ withAudio: true });
    videoOnly = await generateVideoFixture({ withAudio: false });
  }, 60000);

  afterAll(async () => {
    for (const key of createdKeys) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
    }
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  /** A video row in `status` whose original is `body` in the bucket. */
  async function seedVideo(
    status: VideoStatus,
    body: Buffer | null,
  ): Promise<Video> {
    const user = await dataSource.getRepository(User).save({
      email: `processing_${randomUUID()}@example.com`,
      password: 'hashed',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'Owner',
      nickname: `owner_${randomUUID().slice(0, 8)}`,
      user_id: user.id,
    });
    const id = randomUUID();
    const storageKey = `videos/${id}/original`;
    createdKeys.push(storageKey, thumbnailKey(id));
    if (body) {
      await storage.putObject(storageKey, body, 'video/mp4');
    }
    return videoRepository.save({
      id,
      public_id: randomUUID().replace(/-/g, '').slice(0, 11),
      channel_id: channel.id,
      title: 'clip',
      status,
      original_filename: 'clip.mp4',
      content_type: 'video/mp4',
      size_bytes: body?.length ?? 1,
      storage_key: storageKey,
      upload_id: null,
    });
  }

  async function thumbnailExists(videoId: string): Promise<boolean> {
    try {
      await s3.send(
        new HeadObjectCommand({ Bucket: bucket(), Key: thumbnailKey(videoId) }),
      );
      return true;
    } catch (error) {
      if ((error as Error).name === 'NotFound') return false;
      throw error;
    }
  }

  describe('process', () => {
    it('should take a valid video to ready with its metadata and a 1280 px JPEG thumbnail', async () => {
      const video = await seedVideo(VideoStatus.PROCESSING, withAudio);

      await service.process(video.id);

      const saved = await videoRepository.findOneByOrFail({ id: video.id });
      expect(saved).toMatchObject({
        status: VideoStatus.READY,
        failure_reason: null,
        width: 426,
        height: 240,
        video_codec: 'h264',
        audio_codec: 'aac',
        thumbnail_key: thumbnailKey(video.id),
      });
      expect(saved.duration_seconds).toBeCloseTo(3, 0);
      expect(saved.container_format).toContain('mp4');

      const object = await s3.send(
        new GetObjectCommand({ Bucket: bucket(), Key: thumbnailKey(video.id) }),
      );
      expect(object.ContentType).toBe('image/jpeg');
      const jpeg = Buffer.from(await object.Body!.transformToByteArray());
      expect(jpeg.subarray(0, 2)).toEqual(JPEG_MAGIC);
      const probe = spawnSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-print_format',
          'json',
          '-show_streams',
          '-i',
          'pipe:0',
        ],
        { input: jpeg },
      );
      const [stream] = JSON.parse(probe.stdout.toString()).streams;
      expect(stream.width).toBe(1280);
    });

    it('should keep audio_codec null for a video without an audio stream', async () => {
      const video = await seedVideo(VideoStatus.PROCESSING, videoOnly);

      await service.process(video.id);

      const saved = await videoRepository.findOneByOrFail({ id: video.id });
      expect(saved.status).toBe(VideoStatus.READY);
      expect(saved.video_codec).toBe('h264');
      expect(saved.audio_codec).toBeNull();
    });

    it('should fail an invalid file with invalid_media and throw UnrecoverableError', async () => {
      const video = await seedVideo(
        VideoStatus.PROCESSING,
        generateInvalidFixture(),
      );

      await expect(service.process(video.id)).rejects.toBeInstanceOf(
        UnrecoverableError,
      );

      const saved = await videoRepository.findOneByOrFail({ id: video.id });
      expect(saved).toMatchObject({
        status: VideoStatus.FAILED,
        failure_reason: VideoFailureReason.INVALID_MEDIA,
        thumbnail_key: null,
        duration_seconds: null,
      });
      expect(await thumbnailExists(video.id)).toBe(false);
    });

    it('should leave a video that is already ready untouched', async () => {
      // No original in the bucket: touching storage would make the test fail.
      const video = await seedVideo(VideoStatus.READY, null);
      const before = await videoRepository.findOneByOrFail({ id: video.id });

      await service.process(video.id);

      const after = await videoRepository.findOneByOrFail({ id: video.id });
      expect(after).toEqual(before);
      expect(await thumbnailExists(video.id)).toBe(false);
    });

    it('should rethrow a transient storage error without changing the video', async () => {
      // The original is missing: a storage failure, not an invalid file.
      const video = await seedVideo(VideoStatus.PROCESSING, null);

      let error: unknown;
      try {
        await service.process(video.id);
      } catch (caught) {
        error = caught;
      }

      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(UnrecoverableError);
      const saved = await videoRepository.findOneByOrFail({ id: video.id });
      expect(saved.status).toBe(VideoStatus.PROCESSING);
    });
  });

  describe('markProcessingFailed', () => {
    it('should move a processing video to failed with processing_failed', async () => {
      const video = await seedVideo(VideoStatus.PROCESSING, null);

      await expect(service.markProcessingFailed(video.id)).resolves.toBe(true);

      const saved = await videoRepository.findOneByOrFail({ id: video.id });
      expect(saved.status).toBe(VideoStatus.FAILED);
      expect(saved.failure_reason).toBe(VideoFailureReason.PROCESSING_FAILED);
    });

    it('should not touch a video that already left processing', async () => {
      const video = await seedVideo(VideoStatus.READY, null);

      await expect(service.markProcessingFailed(video.id)).resolves.toBe(false);

      const saved = await videoRepository.findOneByOrFail({ id: video.id });
      expect(saved.status).toBe(VideoStatus.READY);
      expect(saved.failure_reason).toBeNull();
    });
  });
});
