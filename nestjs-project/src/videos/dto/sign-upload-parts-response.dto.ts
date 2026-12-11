import { ApiProperty } from '@nestjs/swagger';

export class UploadPartUrlDto {
  @ApiProperty({ example: 1 })
  part_number: number;

  @ApiProperty({
    example:
      'http://localhost:9000/streamtube/videos/.../original?partNumber=1&uploadId=...&X-Amz-Expires=3600&X-Amz-Signature=...',
    description: 'Presigned UploadPart URL; PUT the raw part bytes to it',
  })
  url: string;
}

export class SignUploadPartsResponseDto {
  @ApiProperty({ type: [UploadPartUrlDto] })
  parts: UploadPartUrlDto[];

  @ApiProperty({ example: 3600, description: 'Validity of every URL' })
  expires_in_seconds: number;
}
