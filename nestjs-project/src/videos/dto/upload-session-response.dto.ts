import { ApiProperty } from '@nestjs/swagger';
import type { UploadSession } from '../videos.service';
import { VideoStatus } from '../videos.constants';

export class UploadPartUrlDto {
  @ApiProperty({ example: 1 })
  partNumber: number;

  /** Presigned URL for a PUT of this part directly to the object storage. */
  @ApiProperty({
    description:
      'Presigned URL for a PUT of this part directly to the object storage',
  })
  url: string;
}

export class UploadSessionResponseDto {
  /** Unique public identifier of the video (11 characters). */
  @ApiProperty({ example: 'Ab3_dE5-gH7' })
  publicId: string;

  @ApiProperty({ example: 'aula' })
  title: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.DRAFT })
  status: VideoStatus;

  /** Size in bytes of every part except the last one. */
  @ApiProperty({ example: 67108864 })
  partSize: number;

  @ApiProperty({ example: 1 })
  partCount: number;

  @ApiProperty({ type: [UploadPartUrlDto] })
  parts: UploadPartUrlDto[];

  /** ISO-8601 instant after which the part URLs stop working. */
  @ApiProperty({ format: 'date-time' })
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
