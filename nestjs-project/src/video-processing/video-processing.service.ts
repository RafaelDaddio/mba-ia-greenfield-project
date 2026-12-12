import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { UnrecoverableError } from 'bullmq';
import { Repository } from 'typeorm';
import {
  InvalidMediaError,
  MediaProbeService,
} from '../media/media-probe.service';
import { StorageService } from '../storage/storage.service';
import {
  Video,
  VideoFailureReason,
  VideoStatus,
} from '../videos/entities/video.entity';
import {
  SOURCE_URL_EXPIRATION_SECONDS,
  THUMBNAIL_CONTENT_TYPE,
  THUMBNAIL_POSITION_RATIO,
  thumbnailKey,
} from './video-processing.constants';

/**
 * Takes a video from `processing` to `ready` (metadata + thumbnail) or
 * `failed`. Every transition is conditional on `status = processing`, so a
 * redelivered job (at-least-once) never applies a transition twice.
 */
@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storageService: StorageService,
    private readonly mediaProbeService: MediaProbeService,
  ) {}

  async process(videoId: string): Promise<void> {
    const video = await this.videoRepository.findOneBy({ id: videoId });
    if (!video || video.status !== VideoStatus.PROCESSING) {
      this.logger.warn(
        `Skipping video ${videoId}: status is ${video?.status ?? 'missing'}, not processing`,
      );
      return;
    }

    // Internal endpoint: ffprobe/ffmpeg read the original with HTTP range
    // requests, never copying it to local disk (phase-03-videos/TD-11).
    const sourceUrl = await this.storageService.presignGetObject(
      video.storage_key,
      { client: 'internal', expiresInSeconds: SOURCE_URL_EXPIRATION_SECONDS },
    );

    try {
      const info = await this.mediaProbeService.probe(sourceUrl);
      const thumbnail = await this.mediaProbeService.extractThumbnail(
        sourceUrl,
        info.duration_seconds * THUMBNAIL_POSITION_RATIO,
      );
      const key = thumbnailKey(video.id);
      await this.storageService.putObject(
        key,
        thumbnail,
        THUMBNAIL_CONTENT_TYPE,
      );

      const transition = await this.videoRepository.update(
        { id: video.id, status: VideoStatus.PROCESSING },
        {
          status: VideoStatus.READY,
          duration_seconds: info.duration_seconds,
          width: info.width,
          height: info.height,
          video_codec: info.video_codec,
          audio_codec: info.audio_codec,
          container_format: info.container_format,
          thumbnail_key: key,
        },
      );
      if (!transition.affected) {
        this.logger.warn(
          `Video ${video.id} left processing while it was being processed; result discarded`,
        );
      }
    } catch (error) {
      if (error instanceof InvalidMediaError) {
        await this.transitionToFailed(
          video.id,
          VideoFailureReason.INVALID_MEDIA,
        );
        // Permanent: BullMQ moves the job to failed without retrying.
        throw new UnrecoverableError(error.message);
      }
      throw error;
    }
  }

  /** Terminal state after the job's last retry failed with a transient error. */
  async markProcessingFailed(videoId: string): Promise<boolean> {
    return this.transitionToFailed(
      videoId,
      VideoFailureReason.PROCESSING_FAILED,
    );
  }

  private async transitionToFailed(
    videoId: string,
    reason: VideoFailureReason,
  ): Promise<boolean> {
    const result = await this.videoRepository.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      { status: VideoStatus.FAILED, failure_reason: reason },
    );
    return !!result.affected;
  }
}
