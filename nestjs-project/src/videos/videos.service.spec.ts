import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  UnsupportedContentTypeException,
  VideoTooLargeException,
} from '../common/exceptions/domain.exception';
import { StorageService } from '../storage/storage.service';
import type { CreateVideoDto } from './dto/create-video.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { MAX_VIDEO_SIZE_BYTES, PART_SIZE_BYTES } from './videos.constants';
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
  };
  const channelsService = { findByUserId: jest.fn() };
  const storageService = {
    createMultipartUpload: jest.fn(),
    abortMultipartUpload: jest.fn(),
  };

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
});
