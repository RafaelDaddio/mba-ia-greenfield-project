import {
  DeleteObjectCommand,
  HeadObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { randomBytes, randomUUID } from 'crypto';
import storageConfig from '../config/storage.config';
import { S3_CLIENTS } from './storage.constants';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

const MIB = 1024 * 1024;

const compileStorage = async (): Promise<TestingModule> =>
  Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
      StorageModule,
    ],
  }).compile();

describe('StorageService (integration, real MinIO)', () => {
  describe('reachable from inside Docker', () => {
    const originalPublicEndpoint = process.env.S3_PUBLIC_ENDPOINT;
    let module: TestingModule;
    let storage: StorageService;
    let s3: S3Client;
    const createdKeys: string[] = [];
    const bucket = () => process.env.S3_BUCKET ?? 'streamtube';
    const newKey = () => {
      const key = `test/storage/${randomUUID()}`;
      createdKeys.push(key);
      return key;
    };

    beforeAll(async () => {
      // Presigned part URLs are signed with the public client; inside Docker the
      // public host is unreachable, so point it at the internal endpoint here.
      process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT;
      module = await compileStorage();
      storage = module.get(StorageService);
      s3 = module.get(S3_CLIENTS.INTERNAL);
    });

    afterAll(async () => {
      for (const key of createdKeys) {
        await s3.send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
      }
      await module.close();
      process.env.S3_PUBLIC_ENDPOINT = originalPublicEndpoint;
    });

    it('completes a 2-part upload sent through presigned URLs', async () => {
      const key = newKey();
      const part1 = randomBytes(5 * MIB);
      const part2 = randomBytes(1234);
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

      for (const [index, body] of [part1, part2].entries()) {
        const url = await storage.presignUploadPart(
          key,
          uploadId,
          index + 1,
          600,
        );
        const response = await fetch(url, { method: 'PUT', body });
        expect(response.status).toBe(200);
      }

      const parts = await storage.listParts(key, uploadId);
      expect(parts.map((p) => [p.partNumber, p.size])).toEqual([
        [1, part1.length],
        [2, part2.length],
      ]);

      await storage.completeMultipartUpload(key, uploadId, parts);

      const head = await s3.send(
        new HeadObjectCommand({ Bucket: bucket(), Key: key }),
      );
      expect(head.ContentLength).toBe(part1.length + part2.length);
      expect(head.ContentType).toBe('video/mp4');
    });

    it('follows pagination when listing parts', async () => {
      const key = newKey();
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      for (const partNumber of [1, 2, 3]) {
        const url = await storage.presignUploadPart(
          key,
          uploadId,
          partNumber,
          600,
        );
        await fetch(url, { method: 'PUT', body: randomBytes(10 + partNumber) });
      }

      const parts = await storage.listParts(key, uploadId, 1);

      expect(parts.map((p) => [p.partNumber, p.size])).toEqual([
        [1, 11],
        [2, 12],
        [3, 13],
      ]);
      await storage.abortMultipartUpload(key, uploadId);
    });

    it('aborts idempotently, including unknown uploads', async () => {
      const key = newKey();
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

      await expect(
        storage.abortMultipartUpload(key, uploadId),
      ).resolves.toBeUndefined();
      await expect(
        storage.abortMultipartUpload(key, uploadId),
      ).resolves.toBeUndefined();
      await expect(
        storage.abortMultipartUpload(key, 'does-not-exist'),
      ).resolves.toBeUndefined();
    });

    it('serves a put object through an internal presigned GET URL', async () => {
      const key = newKey();
      const body = randomBytes(2048);
      await storage.putObject(key, body, 'image/jpeg');

      const url = await storage.presignGetObject(key, {
        client: 'internal',
        expiresInSeconds: 120,
      });
      const response = await fetch(url);

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/jpeg');
      expect(Buffer.from(await response.arrayBuffer()).equals(body)).toBe(true);
    });

    it('returns the requested Content-Disposition on download', async () => {
      const key = newKey();
      await storage.putObject(key, randomBytes(64), 'video/mp4');
      const disposition = `attachment; filename="clip.mp4"; filename*=UTF-8''clip.mp4`;

      const url = await storage.presignGetObject(key, {
        client: 'internal',
        expiresInSeconds: 120,
        contentDisposition: disposition,
      });
      const response = await fetch(url);

      expect(response.status).toBe(200);
      expect(response.headers.get('content-disposition')).toBe(disposition);
    });
  });

  describe('public client', () => {
    let module: TestingModule;
    let storage: StorageService;

    beforeAll(async () => {
      module = await compileStorage();
      storage = module.get(StorageService);
    });

    afterAll(async () => {
      await module.close();
    });

    it('signs GET URLs for the public endpoint with the requested expiry', async () => {
      const url = new URL(
        await storage.presignGetObject('videos/any/original', {
          client: 'public',
          expiresInSeconds: 21600,
        }),
      );

      expect(url.origin).toBe(new URL(process.env.S3_PUBLIC_ENDPOINT!).origin);
      expect(url.searchParams.get('X-Amz-Expires')).toBe('21600');
    });

    it('signs part URLs for the public endpoint', async () => {
      const url = new URL(
        await storage.presignUploadPart(
          'videos/any/original',
          'upload-id',
          1,
          3600,
        ),
      );

      expect(url.origin).toBe(new URL(process.env.S3_PUBLIC_ENDPOINT!).origin);
      expect(url.searchParams.get('X-Amz-Expires')).toBe('3600');
      expect(url.searchParams.get('partNumber')).toBe('1');
    });
  });
});
