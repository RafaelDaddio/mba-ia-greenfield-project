import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { ListMyVideosQueryDto } from './dto/list-my-videos-query.dto';
import { ListVideosResponseDto } from './dto/list-videos-response.dto';
import { toVideoResponse } from './video-response.mapper';
import { VideosService } from './videos.service';

@ApiTags('videos')
@ApiBearerAuth('access-token')
@SkipThrottle()
@Controller('channels/me/videos')
export class ChannelVideosController {
  constructor(private readonly videosService: VideosService) {}

  @Get()
  @ApiOperation({
    summary: "List the caller's own videos",
    description:
      "Every video of the caller's channel, in any status (drafts, processing, ready and failed), newest first.",
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: '1-based page number (default 1)',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Videos per page, 1 to 100 (default 20)',
  })
  @ApiResponse({
    status: 200,
    description: 'One page of videos and the total count',
    type: ListVideosResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'page or limit out of range or not an integer',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async list(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListMyVideosQueryDto,
  ): Promise<ListVideosResponseDto> {
    const { videos, total } = await this.videosService.listOwn(
      user.sub,
      query.page,
      query.limit,
    );
    return { items: videos.map(toVideoResponse), total };
  }
}
