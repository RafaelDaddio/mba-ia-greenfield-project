import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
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
import { SignUploadPartsResponseDto } from './dto/sign-upload-parts-response.dto';
import { SignUploadPartsDto } from './dto/sign-upload-parts.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import {
  toCreateVideoResponse,
  toVideoResponse,
} from './video-response.mapper';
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

  @Get(':public_id')
  @ApiOperation({
    summary: 'Get one of your videos',
    description:
      'Owner view with status, failure reason and media metadata. The stream, download and thumbnail URLs are filled only when the video is ready.',
  })
  @ApiParam({ name: 'public_id', description: 'Public id of the video' })
  @ApiResponse({
    status: 200,
    description: 'The video',
    type: VideoResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: "VIDEO_NOT_FOUND: unknown or not in the caller's channel",
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async findOne(
    @CurrentUser() user: JwtPayload,
    @Param('public_id') publicId: string,
  ): Promise<VideoResponseDto> {
    const video = await this.videosService.getOwned(user.sub, publicId);
    return toVideoResponse(video);
  }

  @Post(':public_id/upload/parts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign a batch of part upload URLs',
    description:
      'Returns presigned URLs to PUT each part straight to object storage. Request them on demand, up to 100 per call; each URL is valid for 3600 seconds.',
  })
  @ApiParam({ name: 'public_id', description: 'Public id of the video' })
  @ApiBody({ type: SignUploadPartsDto })
  @ApiResponse({
    status: 200,
    description: 'Part URLs signed',
    type: SignUploadPartsResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed or PART_NUMBER_OUT_OF_RANGE',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: "VIDEO_NOT_FOUND: unknown or not in the caller's channel",
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'VIDEO_NOT_IN_DRAFT: the upload is already closed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async signUploadParts(
    @CurrentUser() user: JwtPayload,
    @Param('public_id') publicId: string,
    @Body() dto: SignUploadPartsDto,
  ): Promise<SignUploadPartsResponseDto> {
    const { parts, expiresInSeconds } =
      await this.videosService.signUploadParts(
        user.sub,
        publicId,
        dto.part_numbers,
      );
    return {
      parts: parts.map(({ partNumber, url }) => ({
        part_number: partNumber,
        url,
      })),
      expires_in_seconds: expiresInSeconds,
    };
  }

  @Post(':public_id/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Complete the upload and start processing',
    description:
      'Checks that every part 1..part_count was uploaded and that their sizes add up to size_bytes, closes the multipart upload and queues the video for processing. Poll GET /videos/{public_id} for the result.',
  })
  @ApiParam({ name: 'public_id', description: 'Public id of the video' })
  @ApiResponse({
    status: 202,
    description: 'Upload closed; the video is now processing',
    type: VideoResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: "VIDEO_NOT_FOUND: unknown or not in the caller's channel",
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description:
      'VIDEO_NOT_IN_DRAFT, UPLOAD_INCOMPLETE or UPLOAD_SIZE_MISMATCH; on the last two the video stays in draft and the client may retry',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('public_id') publicId: string,
  ): Promise<VideoResponseDto> {
    const video = await this.videosService.completeUpload(user.sub, publicId);
    return toVideoResponse(video);
  }
}
