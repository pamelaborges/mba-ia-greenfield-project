import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import videosConfig from '../config/videos.config';
import {
  StorageService,
  isNoSuchUploadError,
} from '../storage/storage.service';
import { Video } from '../videos/entities/video.entity';
import { VIDEO_FAILURE_REASONS, VideoStatus } from '../videos/videos.constants';

const HOUR_MS = 60 * 60 * 1000;

/**
 * Janitor of TD-05: drafts whose upload was never completed are closed after
 * `draftTtlHours` — the multipart upload is aborted (frees the parts in the
 * storage) and the video becomes `failed` / `UPLOAD_ABANDONED`.
 */
@Injectable()
export class StaleDraftSweeperService {
  private readonly logger = new Logger(StaleDraftSweeperService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storage: StorageService,
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
  ) {}

  async sweep(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(
      now.getTime() - this.config.draftTtlHours * HOUR_MS,
    );
    const stale = await this.videoRepository.find({
      where: { status: VideoStatus.DRAFT, created_at: LessThan(cutoff) },
    });

    for (const video of stale) {
      if (video.upload_id) {
        await this.abortUpload(video.source_key, video.upload_id);
      }
      // Guarded on `draft` so a draft completed meanwhile is not clobbered.
      await this.videoRepository.update(
        { id: video.id, status: VideoStatus.DRAFT },
        {
          status: VideoStatus.FAILED,
          failure_reason: VIDEO_FAILURE_REASONS.UPLOAD_ABANDONED,
          upload_id: null,
        },
      );
    }

    if (stale.length > 0) {
      this.logger.log(`Closed ${stale.length} abandoned draft(s)`);
    }
    return stale.length;
  }

  private async abortUpload(key: string, uploadId: string): Promise<void> {
    try {
      await this.storage.abortMultipartUpload(key, uploadId);
    } catch (error) {
      // Already gone (aborted earlier or expired by a lifecycle rule) is the
      // outcome we want, not a failure.
      if (!isNoSuchUploadError(error)) throw error;
    }
  }
}
