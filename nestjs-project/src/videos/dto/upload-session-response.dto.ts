import { ApiProperty } from '@nestjs/swagger';
import type { UploadSession } from '../videos.service';
import { VideoStatus } from '../videos.constants';

export class UploadPartUrlDto {
  partNumber: number;

  /** Presigned URL for a PUT of this part directly to the object storage. */
  url: string;
}

export class UploadSessionResponseDto {
  /** Unique public identifier of the video (11 characters). */
  publicId: string;

  title: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.DRAFT })
  status: VideoStatus;

  /** Size in bytes of every part except the last one. */
  partSize: number;

  partCount: number;

  parts: UploadPartUrlDto[];

  /** ISO-8601 instant after which the part URLs stop working. */
  urlsExpireAt: string;
}

export function toUploadSessionResponse(
  session: UploadSession,
): UploadSessionResponseDto {
  return {
    publicId: session.video.public_id,
    title: session.video.title,
    status: session.video.status,
    partSize: session.video.part_size,
    partCount: session.video.part_count,
    parts: session.parts,
    urlsExpireAt: session.urlsExpireAt.toISOString(),
  };
}
