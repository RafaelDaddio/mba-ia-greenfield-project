import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  PartNumberOutOfRangeException,
  UnsupportedContentTypeException,
  UploadIncompleteException,
  UploadSizeMismatchException,
  VideoNotFoundException,
  VideoNotInDraftException,
  VideoTooLargeException,
} from '../common/exceptions/domain.exception';
import { QUEUES } from '../queue/queue.constants';
import { StorageService } from '../storage/storage.service';
import type { CreateVideoDto } from './dto/create-video.dto';
import { Video, VideoStatus } from './entities/video.entity';
import {
  MAX_VIDEO_SIZE_BYTES,
  PART_SIZE_BYTES,
  PART_URL_EXPIRATION_SECONDS,
} from './videos.constants';
import { VideosService } from './videos.service';

const USER_ID = 'user-1';
const CHANNEL_ID = 'channel-1';
const UPLOAD_ID = 'upload-1';

const buildDto = (overrides: Partial<CreateVideoDto> = {}): CreateVideoDto => ({
  file_name: 'aula.mp4',
  size_bytes: 1000,
  content_type: 'video/mp4',
  ...overrides,
});

const uniqueViolation = (): QueryFailedError =>
  Object.assign(new QueryFailedError('INSERT', [], new Error('duplicate')), {
    code: '23505',
    detail: 'Key (public_id)=(abc) already exists.',
  });

describe('VideosService', () => {
  let service: VideosService;
  let inserted: Partial<Video>[];
  const videoRepository = {
    insert: jest.fn(),
    findOneByOrFail: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
  };
  const channelsService = { findByUserId: jest.fn() };
  const storageService = {
    createMultipartUpload: jest.fn(),
    abortMultipartUpload: jest.fn(),
    presignUploadPart: jest.fn(),
    listParts: jest.fn(),
    completeMultipartUpload: jest.fn(),
  };
  const processingQueue = { add: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    inserted = [];
    channelsService.findByUserId.mockResolvedValue({ id: CHANNEL_ID });
    storageService.createMultipartUpload.mockResolvedValue(UPLOAD_ID);
    videoRepository.insert.mockImplementation((row: Partial<Video>) => {
      inserted.push(row);
      return Promise.resolve();
    });
    videoRepository.findOneByOrFail.mockImplementation(() =>
      Promise.resolve({ ...inserted[inserted.length - 1] }),
    );

    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: getRepositoryToken(Video), useValue: videoRepository },
        { provide: ChannelsService, useValue: channelsService },
        { provide: StorageService, useValue: storageService },
        {
          provide: getQueueToken(QUEUES.VIDEO_PROCESSING),
          useValue: processingQueue,
        },
      ],
    }).compile();
    service = module.get(VideosService);
  });

  describe('createDraft', () => {
    it('should reject a content type outside video/* before touching storage', async () => {
      await expect(
        service.createDraft(USER_ID, buildDto({ content_type: 'image/png' })),
      ).rejects.toBeInstanceOf(UnsupportedContentTypeException);
      expect(storageService.createMultipartUpload).not.toHaveBeenCalled();
      expect(videoRepository.insert).not.toHaveBeenCalled();
    });

    it('should reject a size above 10 GiB before touching storage', async () => {
      await expect(
        service.createDraft(
          USER_ID,
          buildDto({ size_bytes: MAX_VIDEO_SIZE_BYTES + 1 }),
        ),
      ).rejects.toBeInstanceOf(VideoTooLargeException);
      expect(storageService.createMultipartUpload).not.toHaveBeenCalled();
    });

    it('should accept exactly 10 GiB', async () => {
      const { partCount } = await service.createDraft(
        USER_ID,
        buildDto({ size_bytes: MAX_VIDEO_SIZE_BYTES }),
      );
      expect(partCount).toBe(160);
    });

    it('should default the title to the file name without its extension', async () => {
      const { video } = await service.createDraft(
        USER_ID,
        buildDto({ file_name: 'minha.aula.mp4' }),
      );
      expect(video.title).toBe('minha.aula');
    });

    it('should keep an explicit title', async () => {
      const { video } = await service.createDraft(
        USER_ID,
        buildDto({ title: 'Minha aula' }),
      );
      expect(video.title).toBe('Minha aula');
    });

    it.each([
      [PART_SIZE_BYTES * 2, 2],
      [150000000, 3],
      [1, 1],
    ])('should compute part_count for %d bytes as %d', async (size, count) => {
      const { partCount } = await service.createDraft(
        USER_ID,
        buildDto({ size_bytes: size }),
      );
      expect(partCount).toBe(count);
    });

    it("should insert a draft in the user's channel keyed by its own id", async () => {
      const { video } = await service.createDraft(USER_ID, buildDto());

      expect(channelsService.findByUserId).toHaveBeenCalledWith(USER_ID);
      expect(video).toMatchObject({
        channel_id: CHANNEL_ID,
        status: VideoStatus.DRAFT,
        upload_id: UPLOAD_ID,
        storage_key: `videos/${video.id}/original`,
      });
      expect(storageService.createMultipartUpload).toHaveBeenCalledWith(
        `videos/${video.id}/original`,
        'video/mp4',
      );
    });

    it('should retry with a new public_id on a unique violation', async () => {
      videoRepository.insert
        .mockImplementationOnce((row: Partial<Video>) => {
          inserted.push(row);
          return Promise.reject(uniqueViolation());
        })
        .mockImplementationOnce((row: Partial<Video>) => {
          inserted.push(row);
          return Promise.resolve();
        });

      await service.createDraft(USER_ID, buildDto());

      expect(videoRepository.insert).toHaveBeenCalledTimes(2);
      expect(inserted[0].public_id).not.toBe(inserted[1].public_id);
    });

    it('should abort the multipart upload when the draft cannot be stored', async () => {
      const failure = new Error('db down');
      videoRepository.insert.mockRejectedValueOnce(failure);

      await expect(service.createDraft(USER_ID, buildDto())).rejects.toBe(
        failure,
      );
      expect(storageService.abortMultipartUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^videos\/.+\/original$/),
        UPLOAD_ID,
      );
    });
  });

  describe('signUploadParts', () => {
    const PUBLIC_ID = 'pub-1';
    const STORAGE_KEY = 'videos/v1/original';
    const buildVideo = (overrides: Partial<Video> = {}): Partial<Video> => ({
      public_id: PUBLIC_ID,
      status: VideoStatus.DRAFT,
      size_bytes: 150000000,
      storage_key: STORAGE_KEY,
      upload_id: UPLOAD_ID,
      ...overrides,
    });

    beforeEach(() => {
      storageService.presignUploadPart.mockImplementation(
        (_key: string, _uploadId: string, partNumber: number) =>
          Promise.resolve(`https://storage/part-${partNumber}`),
      );
    });

    it('should look the video up within the caller channel', async () => {
      videoRepository.findOne.mockResolvedValue(buildVideo());

      await service.signUploadParts(USER_ID, PUBLIC_ID, [1]);

      expect(videoRepository.findOne).toHaveBeenCalledWith({
        where: { public_id: PUBLIC_ID, channel: { user_id: USER_ID } },
      });
    });

    it('should report VIDEO_NOT_FOUND when the lookup finds nothing', async () => {
      videoRepository.findOne.mockResolvedValue(null);

      await expect(
        service.signUploadParts(USER_ID, PUBLIC_ID, [1]),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
      expect(storageService.presignUploadPart).not.toHaveBeenCalled();
    });

    it.each([VideoStatus.PROCESSING, VideoStatus.READY, VideoStatus.FAILED])(
      'should reject a video in %s with VIDEO_NOT_IN_DRAFT',
      async (status) => {
        videoRepository.findOne.mockResolvedValue(buildVideo({ status }));

        await expect(
          service.signUploadParts(USER_ID, PUBLIC_ID, [1]),
        ).rejects.toBeInstanceOf(VideoNotInDraftException);
        expect(storageService.presignUploadPart).not.toHaveBeenCalled();
      },
    );

    it('should reject a part number above part_count without signing any part', async () => {
      videoRepository.findOne.mockResolvedValue(buildVideo());

      await expect(
        service.signUploadParts(USER_ID, PUBLIC_ID, [1, 4]),
      ).rejects.toBeInstanceOf(PartNumberOutOfRangeException);
      expect(storageService.presignUploadPart).not.toHaveBeenCalled();
    });

    it('should accept the last part', async () => {
      videoRepository.findOne.mockResolvedValue(buildVideo());

      const result = await service.signUploadParts(USER_ID, PUBLIC_ID, [3]);

      expect(result.parts).toEqual([
        { partNumber: 3, url: 'https://storage/part-3' },
      ]);
    });

    it('should sign every requested part for one hour, in request order', async () => {
      videoRepository.findOne.mockResolvedValue(buildVideo());

      const result = await service.signUploadParts(USER_ID, PUBLIC_ID, [2, 1]);

      expect(result).toEqual({
        parts: [
          { partNumber: 2, url: 'https://storage/part-2' },
          { partNumber: 1, url: 'https://storage/part-1' },
        ],
        expiresInSeconds: PART_URL_EXPIRATION_SECONDS,
      });
      expect(storageService.presignUploadPart).toHaveBeenCalledWith(
        STORAGE_KEY,
        UPLOAD_ID,
        2,
        3600,
      );
    });
  });

  describe('completeUpload', () => {
    const VIDEO_ID = 'video-1';
    const PUBLIC_ID = 'pub-1';
    const STORAGE_KEY = `videos/${VIDEO_ID}/original`;
    const SIZE = PART_SIZE_BYTES + 100; // part_count = 2
    const buildVideo = (overrides: Partial<Video> = {}): Partial<Video> => ({
      id: VIDEO_ID,
      public_id: PUBLIC_ID,
      status: VideoStatus.DRAFT,
      size_bytes: SIZE,
      storage_key: STORAGE_KEY,
      upload_id: UPLOAD_ID,
      ...overrides,
    });
    const part = (partNumber: number, size: number) => ({
      partNumber,
      etag: `"etag-${partNumber}"`,
      size,
    });

    beforeEach(() => {
      videoRepository.findOne.mockResolvedValue(buildVideo());
      storageService.listParts.mockResolvedValue([
        part(2, 100),
        part(1, PART_SIZE_BYTES),
      ]);
      videoRepository.update.mockResolvedValue({ affected: 1 });
      videoRepository.findOneByOrFail.mockResolvedValue(
        buildVideo({ status: VideoStatus.PROCESSING, upload_id: null }),
      );
    });

    it('should report VIDEO_NOT_FOUND for a video outside the caller channel', async () => {
      videoRepository.findOne.mockResolvedValue(null);

      await expect(
        service.completeUpload(USER_ID, PUBLIC_ID),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it.each([VideoStatus.PROCESSING, VideoStatus.READY, VideoStatus.FAILED])(
      'should reject a video in %s with VIDEO_NOT_IN_DRAFT before reading parts',
      async (status) => {
        videoRepository.findOne.mockResolvedValue(
          buildVideo({ status, upload_id: null }),
        );

        await expect(
          service.completeUpload(USER_ID, PUBLIC_ID),
        ).rejects.toBeInstanceOf(VideoNotInDraftException);
        expect(storageService.listParts).not.toHaveBeenCalled();
        expect(processingQueue.add).not.toHaveBeenCalled();
      },
    );

    it('should reject a missing part with UPLOAD_INCOMPLETE and leave the video alone', async () => {
      storageService.listParts.mockResolvedValue([part(2, 100)]);

      await expect(
        service.completeUpload(USER_ID, PUBLIC_ID),
      ).rejects.toBeInstanceOf(UploadIncompleteException);
      expect(storageService.completeMultipartUpload).not.toHaveBeenCalled();
      expect(videoRepository.update).not.toHaveBeenCalled();
      expect(processingQueue.add).not.toHaveBeenCalled();
    });

    it('should reject a total size different from size_bytes with UPLOAD_SIZE_MISMATCH', async () => {
      storageService.listParts.mockResolvedValue([
        part(1, PART_SIZE_BYTES),
        part(2, 99),
      ]);

      await expect(
        service.completeUpload(USER_ID, PUBLIC_ID),
      ).rejects.toBeInstanceOf(UploadSizeMismatchException);
      expect(storageService.completeMultipartUpload).not.toHaveBeenCalled();
      expect(videoRepository.update).not.toHaveBeenCalled();
    });

    it('should complete with the listed ETags in part order, move to processing and enqueue once', async () => {
      const result = await service.completeUpload(USER_ID, PUBLIC_ID);

      expect(storageService.completeMultipartUpload).toHaveBeenCalledWith(
        STORAGE_KEY,
        UPLOAD_ID,
        [
          { partNumber: 1, etag: '"etag-1"' },
          { partNumber: 2, etag: '"etag-2"' },
        ],
      );
      expect(videoRepository.update).toHaveBeenCalledWith(
        { id: VIDEO_ID, status: VideoStatus.DRAFT },
        { status: VideoStatus.PROCESSING, upload_id: null },
      );
      expect(processingQueue.add).toHaveBeenCalledTimes(1);
      expect(processingQueue.add).toHaveBeenCalledWith(
        'process-video',
        { videoId: VIDEO_ID },
        expect.objectContaining({
          jobId: VIDEO_ID,
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
        }),
      );
      expect(result.status).toBe(VideoStatus.PROCESSING);
    });

    it('should answer VIDEO_NOT_IN_DRAFT without enqueuing when the transition is lost to a concurrent call', async () => {
      videoRepository.update.mockResolvedValue({ affected: 0 });

      await expect(
        service.completeUpload(USER_ID, PUBLIC_ID),
      ).rejects.toBeInstanceOf(VideoNotInDraftException);
      expect(processingQueue.add).not.toHaveBeenCalled();
    });

    it('should answer VIDEO_NOT_IN_DRAFT when storage says the upload was already completed', async () => {
      storageService.completeMultipartUpload.mockRejectedValue(
        Object.assign(new Error('gone'), { name: 'NoSuchUpload' }),
      );

      await expect(
        service.completeUpload(USER_ID, PUBLIC_ID),
      ).rejects.toBeInstanceOf(VideoNotInDraftException);
      expect(videoRepository.update).not.toHaveBeenCalled();
      expect(processingQueue.add).not.toHaveBeenCalled();
    });

    it('should propagate any other storage failure unchanged', async () => {
      const failure = new Error('minio down');
      storageService.completeMultipartUpload.mockRejectedValue(failure);

      await expect(service.completeUpload(USER_ID, PUBLIC_ID)).rejects.toBe(
        failure,
      );
      expect(videoRepository.update).not.toHaveBeenCalled();
    });
  });
});
