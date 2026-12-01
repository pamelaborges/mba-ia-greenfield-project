import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import videosConfig from '../config/videos.config';
import { StorageService } from '../storage/storage.service';
import { Video } from '../videos/entities/video.entity';
import {
  VIDEO_THUMBNAIL_CONTENT_TYPE,
  VideoStatus,
  buildThumbnailKey,
  type VideoFailureReason,
} from '../videos/videos.constants';
import { FfmpegService } from './ffmpeg/ffmpeg.service';

const THUMBNAIL_MAX_OFFSET_SECONDS = 1;

@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storage: StorageService,
    private readonly ffmpeg: FfmpegService,
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
  ) {}

  /**
   * Extracts duration/metadata and generates the thumbnail of an uploaded
   * video (TD-06/07/08). Idempotent: a `ready` video is left untouched, and
   * the thumbnail key is deterministic, so a redelivered job is harmless.
   */
  async process(videoId: string): Promise<void> {
    const video = await this.videoRepository.findOne({
      where: { id: videoId },
    });
    if (!video) {
      throw new Error(`Video ${videoId} not found`);
    }
    if (video.status === VideoStatus.READY) {
      this.logger.log(`Video ${videoId} already ready — skipping`);
      return;
    }
    if (
      video.status !== VideoStatus.UPLOADED &&
      video.status !== VideoStatus.PROCESSING
    ) {
      this.logger.warn(
        `Video ${videoId} is ${video.status}, not processable — skipping`,
      );
      return;
    }

    await this.videoRepository.update(
      { id: video.id },
      { status: VideoStatus.PROCESSING },
    );

    // FFmpeg reads the original straight from the storage through a
    // short-lived URL, fetching only the byte ranges it needs (TD-08).
    const sourceUrl = await this.storage.presignGetObject(video.source_key, {
      expiresIn: this.config.processingUrlTtlSeconds,
      signer: 'internal',
    });

    const probe = await this.ffmpeg.probe(sourceUrl);
    const thumbnail = await this.ffmpeg.extractThumbnail(
      sourceUrl,
      thumbnailOffset(probe.durationSeconds),
    );

    const thumbnailKey = buildThumbnailKey(video.id);
    await this.storage.putObject(
      thumbnailKey,
      thumbnail,
      VIDEO_THUMBNAIL_CONTENT_TYPE,
    );

    await this.videoRepository.update(
      { id: video.id },
      {
        status: VideoStatus.READY,
        duration_seconds: probe.durationSeconds,
        metadata: probe.metadata,
        thumbnail_key: thumbnailKey,
        failure_reason: null,
      },
    );
  }

  /** Final failure (TD-11). Never downgrades a video that is already ready. */
  async markFailed(videoId: string, reason: VideoFailureReason): Promise<void> {
    await this.videoRepository.update(
      { id: videoId, status: Not(VideoStatus.READY) },
      { status: VideoStatus.FAILED, failure_reason: reason },
    );
  }
}

export function thumbnailOffset(durationSeconds: number): number {
  return Math.min(THUMBNAIL_MAX_OFFSET_SECONDS, durationSeconds / 2);
}
