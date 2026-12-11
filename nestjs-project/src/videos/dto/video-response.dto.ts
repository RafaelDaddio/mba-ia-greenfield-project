import { ApiProperty } from '@nestjs/swagger';
import { VideoFailureReason, VideoStatus } from '../entities/video.entity';

export class VideoResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ', minLength: 11, maxLength: 11 })
  public_id: string;

  @ApiProperty({ example: 'aula' })
  title: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.DRAFT })
  status: VideoStatus;

  @ApiProperty({ enum: VideoFailureReason, nullable: true, example: null })
  failure_reason: VideoFailureReason | null;

  @ApiProperty({ example: 'aula.mp4' })
  original_filename: string;

  @ApiProperty({ example: 'video/mp4' })
  content_type: string;

  @ApiProperty({ example: 150000000 })
  size_bytes: number;

  @ApiProperty({ type: Number, nullable: true, example: null })
  duration_seconds: number | null;

  @ApiProperty({ type: Number, nullable: true, example: null })
  width: number | null;

  @ApiProperty({ type: Number, nullable: true, example: null })
  height: number | null;

  @ApiProperty({ type: String, nullable: true, example: null })
  video_codec: string | null;

  @ApiProperty({ type: String, nullable: true, example: null })
  audio_codec: string | null;

  @ApiProperty({ type: String, nullable: true, example: null })
  container_format: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: '/videos/{public_id}/stream when status is ready',
  })
  stream_url: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: '/videos/{public_id}/download when status is ready',
  })
  download_url: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: '/videos/{public_id}/thumbnail when status is ready',
  })
  thumbnail_url: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  created_at: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updated_at: string;
}
