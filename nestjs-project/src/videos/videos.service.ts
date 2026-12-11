import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { QueryFailedError, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  PartNumberOutOfRangeException,
  UnsupportedContentTypeException,
  VideoNotFoundException,
  VideoNotInDraftException,
  VideoTooLargeException,
} from '../common/exceptions/domain.exception';
import { StorageService } from '../storage/storage.service';
import type { CreateVideoDto } from './dto/create-video.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { computePartCount } from './video-response.mapper';
import {
  MAX_VIDEO_SIZE_BYTES,
  PART_URL_EXPIRATION_SECONDS,
  PUBLIC_ID_MAX_ATTEMPTS,
  VIDEO_CONTENT_TYPE_PREFIX,
} from './videos.constants';

const PG_UNIQUE_VIOLATION = '23505';
const PUBLIC_ID_COLUMN = 'public_id';

function isUniqueViolationOn(err: unknown, column: string): boolean {
  if (!(err instanceof QueryFailedError)) return false;
  const e = err as QueryFailedError & { code?: string; detail?: string };
  return e.code === PG_UNIQUE_VIOLATION && !!e.detail?.includes(column);
}

function titleFromFileName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

export interface CreatedDraft {
  video: Video;
  partCount: number;
}

export interface SignedUploadParts {
  parts: { partNumber: number; url: string }[];
  expiresInSeconds: number;
}

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
  ) {}

  async createDraft(
    userId: string,
    dto: CreateVideoDto,
  ): Promise<CreatedDraft> {
    if (!dto.content_type.startsWith(VIDEO_CONTENT_TYPE_PREFIX)) {
      throw new UnsupportedContentTypeException();
    }
    if (dto.size_bytes > MAX_VIDEO_SIZE_BYTES) {
      throw new VideoTooLargeException();
    }

    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) {
      throw new Error(`User ${userId} has no channel`);
    }

    const id = randomUUID();
    const storageKey = `videos/${id}/original`;
    const uploadId = await this.storageService.createMultipartUpload(
      storageKey,
      dto.content_type,
    );

    try {
      const video = await this.insertWithUniquePublicId({
        id,
        channel_id: channel.id,
        title: dto.title ?? titleFromFileName(dto.file_name),
        status: VideoStatus.DRAFT,
        original_filename: dto.file_name,
        content_type: dto.content_type,
        size_bytes: dto.size_bytes,
        storage_key: storageKey,
        upload_id: uploadId,
      });
      return { video, partCount: computePartCount(video.size_bytes) };
    } catch (err) {
      // Without a draft row the stale-draft cleanup would never abort it.
      await this.storageService.abortMultipartUpload(storageKey, uploadId);
      throw err;
    }
  }

  /**
   * Owner-scoped lookup: a video of another channel is reported exactly like
   * an unknown public_id, so its existence is not revealed.
   */
  async findOwnedByPublicId(userId: string, publicId: string): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { public_id: publicId, channel: { user_id: userId } },
    });
    if (!video) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  async signUploadParts(
    userId: string,
    publicId: string,
    partNumbers: number[],
  ): Promise<SignedUploadParts> {
    const video = await this.findOwnedByPublicId(userId, publicId);
    if (video.status !== VideoStatus.DRAFT || !video.upload_id) {
      throw new VideoNotInDraftException();
    }
    const partCount = computePartCount(video.size_bytes);
    if (partNumbers.some((n) => n < 1 || n > partCount)) {
      throw new PartNumberOutOfRangeException(partCount);
    }

    const uploadId = video.upload_id;
    const parts = await Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await this.storageService.presignUploadPart(
          video.storage_key,
          uploadId,
          partNumber,
          PART_URL_EXPIRATION_SECONDS,
        ),
      })),
    );
    return { parts, expiresInSeconds: PART_URL_EXPIRATION_SECONDS };
  }

  private async insertWithUniquePublicId(
    fields: Omit<Partial<Video>, 'public_id'>,
  ): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      const publicId = generatePublicId();
      try {
        await this.videoRepository.insert({ ...fields, public_id: publicId });
        return await this.videoRepository.findOneByOrFail({ id: fields.id });
      } catch (err) {
        if (
          !isUniqueViolationOn(err, PUBLIC_ID_COLUMN) ||
          attempt >= PUBLIC_ID_MAX_ATTEMPTS
        ) {
          throw err;
        }
      }
    }
  }
}
