import { DeleteObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { spawnSync } from 'child_process';
import { randomUUID } from 'crypto';
import storageConfig from '../config/storage.config';
import { S3_CLIENTS } from '../storage/storage.constants';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  generateInvalidFixture,
  generateVideoFixture,
} from '../test/video-fixtures';
import { InvalidMediaError, MediaProbeService } from './media-probe.service';
import { MediaModule } from './media.module';

const URL_TTL_SECONDS = 600;

describe('MediaProbeService (integration, real ffmpeg + MinIO)', () => {
  let module: TestingModule;
  let media: MediaProbeService;
  let storage: StorageService;
  let s3: S3Client;
  let withAudioUrl: string;
  let videoOnlyUrl: string;
  let invalidUrl: string;
  const createdKeys: string[] = [];
  const bucket = () => process.env.S3_BUCKET ?? 'streamtube';

  const upload = async (body: Buffer, contentType: string): Promise<string> => {
    const key = `test/media/${randomUUID()}`;
    createdKeys.push(key);
    await storage.putObject(key, body, contentType);
    return storage.presignGetObject(key, {
      client: 'internal',
      expiresInSeconds: URL_TTL_SECONDS,
    });
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
        MediaModule,
      ],
    }).compile();
    media = module.get(MediaProbeService);
    storage = module.get(StorageService);
    s3 = module.get(S3_CLIENTS.INTERNAL);

    withAudioUrl = await upload(
      await generateVideoFixture({ withAudio: true }),
      'video/mp4',
    );
    videoOnlyUrl = await upload(
      await generateVideoFixture({ withAudio: false }),
      'video/mp4',
    );
    invalidUrl = await upload(generateInvalidFixture(), 'video/mp4');
  });

  afterAll(async () => {
    for (const key of createdKeys) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
    }
    await module.close();
  });

  describe('probe', () => {
    it('should read the metadata of a 3 s MP4 with audio through a presigned URL', async () => {
      const info = await media.probe(withAudioUrl);

      expect(info.duration_seconds).toBeCloseTo(3, 1);
      expect(info.width).toBe(426);
      expect(info.height).toBe(240);
      expect(info.video_codec).toBe('h264');
      expect(info.audio_codec).toBe('aac');
      expect(info.container_format).toContain('mp4');
    });

    it('should return audio_codec null for a video without audio', async () => {
      const info = await media.probe(videoOnlyUrl);

      expect(info.audio_codec).toBeNull();
      expect(info.video_codec).toBe('h264');
    });

    it('should throw InvalidMediaError for random bytes', async () => {
      await expect(media.probe(invalidUrl)).rejects.toBeInstanceOf(
        InvalidMediaError,
      );
    });

    it('should throw a transient error, without the signed URL, when the object is missing', async () => {
      const missingUrl = await storage.presignGetObject(
        `test/media/${randomUUID()}`,
        { client: 'internal', expiresInSeconds: URL_TTL_SECONDS },
      );

      let error: unknown;
      try {
        await media.probe(missingUrl);
      } catch (err) {
        error = err;
      }

      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(InvalidMediaError);
      expect((error as Error).message).not.toContain('X-Amz-Signature');
    });
  });

  describe('extractThumbnail', () => {
    it('should return a 1280 px wide JPEG with an even height that keeps the aspect ratio', async () => {
      const jpeg = await media.extractThumbnail(withAudioUrl, 0.3);

      expect(jpeg.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
      const probed = spawnSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'stream=codec_name,width,height',
          '-of',
          'json',
          '-i',
          'pipe:0',
        ],
        { input: jpeg },
      );
      const [stream] = (
        JSON.parse(probed.stdout.toString('utf8')) as {
          streams: { codec_name: string; width: number; height: number }[];
        }
      ).streams;
      expect(stream.codec_name).toBe('mjpeg');
      expect(stream.width).toBe(1280);
      expect(stream.height % 2).toBe(0);
      // 426x240 scaled to 1280 wide is 721.1 px tall, rounded to an even 722.
      expect(stream.height).toBe(722);
    });

    it('should throw InvalidMediaError for random bytes', async () => {
      await expect(
        media.extractThumbnail(invalidUrl, 0),
      ).rejects.toBeInstanceOf(InvalidMediaError);
    });
  });
});
