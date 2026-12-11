import { ApiProperty } from '@nestjs/swagger';
import { VideoResponseDto } from './video-response.dto';

export class ListVideosResponseDto {
  @ApiProperty({
    type: [VideoResponseDto],
    description: 'Newest first (created_at desc)',
  })
  items: VideoResponseDto[];

  @ApiProperty({
    example: 25,
    description: "Total videos of the caller's channel",
  })
  total: number;
}
