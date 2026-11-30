import { ApiProperty } from '@nestjs/swagger';
import type { Video } from '../entities/video.entity';
import { VideoStatus } from '../videos.constants';

export class VideoMetadataDto {
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  bitRate: number | null;
  formatName: string | null;
  frameRate: number | null;
}

export class VideoResponseDto {
  /** Unique public identifier — the video's URL id. */
  publicId: string;

  title: string;

  @ApiProperty({ enum: VideoStatus })
  status: VideoStatus;

  originalFileName: string;

  contentType: string;

  /** Size in bytes. */
  fileSize: number;

  durationSeconds: number | null;

  metadata: VideoMetadataDto | null;

  hasThumbnail: boolean;

  /** Failure code when `status` is `failed` (e.g. INVALID_VIDEO_FILE). */
  failureReason: string | null;

  createdAt: string;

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
