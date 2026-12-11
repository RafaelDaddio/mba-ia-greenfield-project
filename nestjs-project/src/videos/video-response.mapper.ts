import type { CreateVideoResponseDto } from './dto/create-video-response.dto';
import type { VideoResponseDto } from './dto/video-response.dto';
import { VideoStatus, type Video } from './entities/video.entity';
import { PART_SIZE_BYTES } from './videos.constants';

const deliveryUrl = (
  video: Video,
  kind: 'stream' | 'download' | 'thumbnail',
): string | null =>
  video.status === VideoStatus.READY
    ? `/videos/${video.public_id}/${kind}`
    : null;

export function computePartCount(sizeBytes: number): number {
  return Math.ceil(sizeBytes / PART_SIZE_BYTES);
}

export function toVideoResponse(video: Video): VideoResponseDto {
  return {
    public_id: video.public_id,
    title: video.title,
    status: video.status,
    failure_reason: video.failure_reason,
    original_filename: video.original_filename,
    content_type: video.content_type,
    size_bytes: video.size_bytes,
    duration_seconds: video.duration_seconds,
    width: video.width,
    height: video.height,
    video_codec: video.video_codec,
    audio_codec: video.audio_codec,
    container_format: video.container_format,
    stream_url: deliveryUrl(video, 'stream'),
    download_url: deliveryUrl(video, 'download'),
    thumbnail_url: deliveryUrl(video, 'thumbnail'),
    created_at: video.created_at.toISOString(),
    updated_at: video.updated_at.toISOString(),
  };
}

export function toCreateVideoResponse(video: Video): CreateVideoResponseDto {
  return {
    ...toVideoResponse(video),
    upload: {
      part_size_bytes: PART_SIZE_BYTES,
      part_count: computePartCount(video.size_bytes),
    },
  };
}
