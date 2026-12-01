import { ApiProperty } from '@nestjs/swagger';
import type { Video } from '../entities/video.entity';
import { VideoStatus } from '../videos.constants';

export class CompleteUploadResponseDto {
  @ApiProperty({ example: 'Ab3_dE5-gH7' })
  publicId: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.UPLOADED })
  status: VideoStatus;
}

export function toCompleteUploadResponse(
  video: Video,
): CompleteUploadResponseDto {
  return { publicId: video.public_id, status: video.status };
}
