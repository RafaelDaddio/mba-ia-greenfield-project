import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { QUEUES, type ProcessVideoJobData } from '../queue/queue.constants';
import { VideoProcessingService } from './video-processing.service';

const UNRECOVERABLE_ERROR_NAME = 'UnrecoverableError';

/** Consumer of `video-processing`; registered only in the worker graph (TD-02). */
@Processor(QUEUES.VIDEO_PROCESSING)
export class VideoProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessingProcessor.name);

  constructor(private readonly videoProcessingService: VideoProcessingService) {
    super();
  }

  async process(job: Job<ProcessVideoJobData>): Promise<void> {
    await this.videoProcessingService.process(job.data.videoId);
  }

  /**
   * Fires on every failed attempt. Only the last one is terminal: then the
   * video goes to `failed / processing_failed` (phase-03-videos/TD-09).
   */
  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<ProcessVideoJobData> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    const { videoId } = job.data;

    if (error.name === UNRECOVERABLE_ERROR_NAME) {
      // The service already moved the video to failed / invalid_media.
      this.logger.warn(`Video ${videoId} rejected: ${error.message}`);
      return;
    }
    const attempts = job.opts.attempts ?? 1;
    if (job.attemptsMade < attempts) {
      this.logger.warn(
        `Video ${videoId} attempt ${job.attemptsMade}/${attempts} failed, will retry: ${error.message}`,
      );
      return;
    }

    // Event handler: rethrowing would only surface as an unhandled rejection.
    try {
      await this.videoProcessingService.markProcessingFailed(videoId);
      this.logger.error(
        `Video ${videoId} failed after ${attempts} attempts: ${error.message}`,
      );
    } catch (markError) {
      this.logger.error(
        `Could not mark video ${videoId} as failed`,
        (markError as Error).stack,
      );
    }
  }
}
