import { ApiProperty } from '@nestjs/swagger';
import type { Video } from '../entities/video.entity';
import { VideoStatus } from '../videos.constants';

export class VideoMetadataDto {
  @ApiProperty({ type: Number, nullable: true })
  width: number | null;
  @ApiProperty({ type: Number, nullable: true })
  height: number | null;
  @ApiProperty({ type: String, nullable: true, example: 'h264' })
  videoCodec: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'aac' })
  audioCodec: string | null;
  @ApiProperty({ type: Number, nullable: true })
  bitRate: number | null;
  @ApiProperty({ type: String, nullable: true })
  formatName: string | null;
  @ApiProperty({ type: Number, nullable: true, example: 25 })
  frameRate: number | null;
}

export class VideoResponseDto {
  /** Unique public identifier — the video's URL id. */
  @ApiProperty({ example: 'Ab3_dE5-gH7' })
  publicId: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: VideoStatus })
  status: VideoStatus;

  @ApiProperty({ example: 'aula.mp4' })
  originalFileName: string;

  @ApiProperty({ example: 'video/mp4' })
  contentType: string;

  /** Size in bytes. */
  @ApiProperty({ example: 52428800 })
  fileSize: number;

  @ApiProperty({ type: Number, nullable: true, example: 3.04 })
  durationSeconds: number | null;

  @ApiProperty({ type: VideoMetadataDto, nullable: true })
  metadata: VideoMetadataDto | null;

  @ApiProperty()
  hasThumbnail: boolean;

  /** Failure code when `status` is `failed` (e.g. INVALID_VIDEO_FILE). */
  @ApiProperty({ type: String, nullable: true, example: null })
  failureReason: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt: string;

  // Internal fields (id, storage keys, multipart UploadId) are never exposed.
  static fromEntity(video: Video): VideoResponseDto {
    return {
      publicId: video.public_id,
      title: video.title,
      status: video.status,
      originalFileName: video.original_file_name,
      contentType: video.content_type,
      fileSize: video.file_size,
      durationSeconds: video.duration_seconds,
      metadata: video.metadata,
      hasThumbnail: video.thumbnail_key !== null,
      failureReason: video.failure_reason,
      createdAt: video.created_at.toISOString(),
      updatedAt: video.updated_at.toISOString(),
    };
  }
}
