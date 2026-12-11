import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CreateVideoResponseDto } from './dto/create-video-response.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import { toCreateVideoResponse } from './video-response.mapper';
import { VideosService } from './videos.service';

@ApiTags('videos')
@ApiBearerAuth('access-token')
@SkipThrottle()
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a video draft and start its upload',
    description:
      "Registers the video as a draft in the caller's channel and opens a multipart upload in object storage. The file itself never passes through the API: request presigned part URLs next.",
  })
  @ApiBody({ type: CreateVideoDto })
  @ApiResponse({
    status: 201,
    description: 'Draft created; upload plan returned',
    type: CreateVideoResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed, UNSUPPORTED_CONTENT_TYPE or VIDEO_TOO_LARGE',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<CreateVideoResponseDto> {
    const { video } = await this.videosService.createDraft(user.sub, dto);
    return toCreateVideoResponse(video);
  }
}
