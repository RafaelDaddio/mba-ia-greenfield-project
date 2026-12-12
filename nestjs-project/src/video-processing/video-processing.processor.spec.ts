import { Test } from '@nestjs/testing';
import { UnrecoverableError, type Job } from 'bullmq';
import type { ProcessVideoJobData } from '../queue/queue.constants';
import { VideoProcessingProcessor } from './video-processing.processor';
import { VideoProcessingService } from './video-processing.service';

const VIDEO_ID = '7d0f4c52-3a9e-4d8b-9f0e-2b6a1c9e5f11';
const MAX_ATTEMPTS = 3;

function failedJob(attemptsMade: number): Job<ProcessVideoJobData> {
  return {
    data: { videoId: VIDEO_ID },
    opts: { attempts: MAX_ATTEMPTS },
    attemptsMade,
  } as unknown as Job<ProcessVideoJobData>;
}

describe('VideoProcessingProcessor', () => {
  let processor: VideoProcessingProcessor;
  const service = {
    process: jest.fn(),
    markProcessingFailed: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingProcessor,
        { provide: VideoProcessingService, useValue: service },
      ],
    }).compile();
    processor = module.get(VideoProcessingProcessor);
  });

  describe('onFailed', () => {
    it('should mark the video processing_failed when the last attempt is exhausted', async () => {
      service.markProcessingFailed.mockResolvedValue(true);

      await processor.onFailed(
        failedJob(MAX_ATTEMPTS),
        new Error('connect ECONNREFUSED minio:9000'),
      );

      expect(service.markProcessingFailed).toHaveBeenCalledWith(VIDEO_ID);
    });

    it('should not transition the video when attempts remain', async () => {
      await processor.onFailed(
        failedJob(1),
        new Error('connect ECONNREFUSED minio:9000'),
      );

      expect(service.markProcessingFailed).not.toHaveBeenCalled();
    });

    it('should leave an unrecoverable failure to the invalid_media transition', async () => {
      await processor.onFailed(
        failedJob(MAX_ATTEMPTS),
        new UnrecoverableError('No video stream found'),
      );

      expect(service.markProcessingFailed).not.toHaveBeenCalled();
    });

    it('should not reject when marking the video as failed throws', async () => {
      service.markProcessingFailed.mockRejectedValue(
        new Error('connection terminated'),
      );

      await expect(
        processor.onFailed(failedJob(MAX_ATTEMPTS), new Error('timeout')),
      ).resolves.toBeUndefined();
    });
  });
});
