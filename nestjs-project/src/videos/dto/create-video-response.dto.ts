import { ApiProperty } from '@nestjs/swagger';
import { VideoResponseDto } from './video-response.dto';

export class UploadPlanDto {
  @ApiProperty({ example: 67108864, description: 'Always 64 MiB' })
  part_size_bytes: number;

  @ApiProperty({
    example: 3,
    description:
      'ceil(size_bytes / part_size_bytes); parts are numbered 1..part_count',
  })
  part_count: number;
}

export class CreateVideoResponseDto extends VideoResponseDto {
  @ApiProperty({ type: UploadPlanDto })
  upload: UploadPlanDto;
}
