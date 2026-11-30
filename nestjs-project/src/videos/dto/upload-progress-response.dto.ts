import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../videos.constants';
import type { UploadProgress } from '../videos.service';
import { UploadPartUrlDto } from './upload-session-response.dto';

export class UploadProgressResponseDto {
  publicId: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.DRAFT })
  status: VideoStatus;

  partSize: number;

  partCount: number;

  /** Part numbers already received by the storage. */
  uploadedParts: number[];

  /** Fresh presigned URLs for the missing parts only. */
  parts: UploadPartUrlDto[];

  /** ISO-8601 instant after which the part URLs stop working. */
  urlsExpireAt: string;
}

export function toUploadProgressResponse(
  progress: UploadProgress,
): UploadProgressResponseDto {
  return {
    publicId: progress.video.public_id,
    status: progress.video.status,
    partSize: progress.video.part_size,
    partCount: progress.video.part_count,
    uploadedParts: progress.uploadedParts,
    parts: progress.parts,
    urlsExpireAt: progress.urlsExpireAt.toISOString(),
  };
}
