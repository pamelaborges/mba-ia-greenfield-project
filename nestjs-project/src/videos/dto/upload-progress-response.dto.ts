import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../videos.constants';
import type { UploadProgress } from '../videos.service';
import { UploadPartUrlDto } from './upload-session-response.dto';

export class UploadProgressResponseDto {
  @ApiProperty({ example: 'Ab3_dE5-gH7' })
  publicId: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.DRAFT })
  status: VideoStatus;

  @ApiProperty({ example: 67108864 })
  partSize: number;

  @ApiProperty({ example: 3 })
  partCount: number;

  /** Part numbers already received by the storage. */
  @ApiProperty({ type: [Number], example: [1] })
  uploadedParts: number[];

  /** Fresh presigned URLs for the missing parts only. */
  @ApiProperty({ type: [UploadPartUrlDto] })
  parts: UploadPartUrlDto[];

  /** ISO-8601 instant after which the part URLs stop working. */
  @ApiProperty({ format: 'date-time' })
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
