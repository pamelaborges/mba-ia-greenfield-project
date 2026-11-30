import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Redirect,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import {
  CompleteUploadResponseDto,
  toCompleteUploadResponse,
} from './dto/complete-upload-response.dto';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import {
  UploadProgressResponseDto,
  toUploadProgressResponse,
} from './dto/upload-progress-response.dto';
import {
  UploadSessionResponseDto,
  toUploadSessionResponse,
} from './dto/upload-session-response.dto';
import { VideoDeliveryService } from './video-delivery.service';
import { VideosService } from './videos.service';

const errorEnvelope = { $ref: getSchemaPath(ApiErrorEnvelope) };

interface RedirectResponse {
  url: string;
  statusCode: number;
}

const redirectTo = (url: string): RedirectResponse => ({
  url,
  statusCode: HttpStatus.FOUND,
});

@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(
    private readonly videosService: VideosService,
    private readonly deliveryService: VideoDeliveryService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Pre-registers the video as a draft in the caller channel, opens a multipart upload on the object storage and returns presigned URLs to PUT each part directly to the storage.',
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created and upload session opened',
    type: UploadSessionResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 413,
    description: 'File larger than 10 GiB (FILE_TOO_LARGE)',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 415,
    description: 'Unsupported video type (UNSUPPORTED_VIDEO_TYPE)',
    schema: errorEnvelope,
  })
  async initiateUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: InitiateUploadDto,
  ): Promise<UploadSessionResponseDto> {
    const session = await this.videosService.initiateUpload(user.sub, dto);
    return toUploadSessionResponse(session);
  }

  @Get(':publicId/upload')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Resume a video upload',
    description:
      'Lists the parts the storage already received and returns fresh presigned URLs for the missing parts only.',
  })
  @ApiResponse({
    status: 200,
    description: 'Upload progress and URLs for the missing parts',
    type: UploadProgressResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found (VIDEO_NOT_FOUND)',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not a draft (VIDEO_NOT_IN_DRAFT)',
    schema: errorEnvelope,
  })
  async getUploadSession(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<UploadProgressResponseDto> {
    const progress = await this.videosService.getUploadSession(
      publicId,
      user.sub,
    );
    return toUploadProgressResponse(progress);
  }

  @Post(':publicId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete a video upload',
    description:
      'Completes the multipart upload on the storage, confirms the object size against the declared one, moves the video to `uploaded` and enqueues processing. Idempotent while the video is `uploaded`.',
  })
  @ApiResponse({
    status: 200,
    description: 'Upload completed and processing enqueued',
    type: CompleteUploadResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found (VIDEO_NOT_FOUND)',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 409,
    description:
      'Video is not a draft (VIDEO_NOT_IN_DRAFT) or parts are missing (UPLOAD_INCOMPLETE)',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 422,
    description:
      'Stored size differs from the declared size (UPLOAD_SIZE_MISMATCH)',
    schema: errorEnvelope,
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<CompleteUploadResponseDto> {
    const video = await this.videosService.completeUpload(publicId, user.sub);
    return toCompleteUploadResponse(video);
  }

  @Get(':publicId')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get a video',
    description:
      'Returns the lifecycle status (draft → uploaded → processing → ready | failed), extracted metadata and failure reason of a video owned by the caller.',
  })
  @ApiResponse({
    status: 200,
    description: 'Video found',
    type: VideoResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found (VIDEO_NOT_FOUND)',
    schema: errorEnvelope,
  })
  async findOne(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<VideoResponseDto> {
    const video = await this.videosService.findOwnedOrFail(publicId, user.sub);
    return VideoResponseDto.fromEntity(video);
  }

  @Get(':publicId/stream')
  @Redirect()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Stream a video',
    description:
      'Redirects to a presigned URL of the original file; the storage answers Range requests with 206 Partial Content, so playback starts without a full download.',
  })
  @ApiResponse({
    status: 302,
    description:
      'Redirect to a short-lived presigned storage URL (Location header)',
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found (VIDEO_NOT_FOUND)',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not ready (VIDEO_NOT_READY)',
    schema: errorEnvelope,
  })
  async stream(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<RedirectResponse> {
    return redirectTo(
      await this.deliveryService.getStreamUrl(publicId, user.sub),
    );
  }

  @Get(':publicId/download')
  @Redirect()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Download a video',
    description:
      'Redirects to a presigned URL of the original file served with Content-Disposition: attachment and the original file name.',
  })
  @ApiResponse({
    status: 302,
    description:
      'Redirect to a short-lived presigned storage URL (Location header)',
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found (VIDEO_NOT_FOUND)',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not ready (VIDEO_NOT_READY)',
    schema: errorEnvelope,
  })
  async download(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<RedirectResponse> {
    return redirectTo(
      await this.deliveryService.getDownloadUrl(publicId, user.sub),
    );
  }

  @Get(':publicId/thumbnail')
  @Redirect()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get the video thumbnail',
    description:
      'Redirects to a presigned URL of the JPEG thumbnail generated by the worker.',
  })
  @ApiResponse({
    status: 302,
    description:
      'Redirect to a short-lived presigned storage URL (Location header)',
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found (VIDEO_NOT_FOUND)',
    schema: errorEnvelope,
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not ready (VIDEO_NOT_READY)',
    schema: errorEnvelope,
  })
  async thumbnail(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<RedirectResponse> {
    return redirectTo(
      await this.deliveryService.getThumbnailUrl(publicId, user.sub),
    );
  }
}
