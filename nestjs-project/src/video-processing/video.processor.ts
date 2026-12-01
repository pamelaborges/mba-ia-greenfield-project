import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import {
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoJobData,
} from '../queue/queue.constants';
import { VIDEO_FAILURE_REASONS } from '../videos/videos.constants';
import { InvalidVideoFileException } from './video-processing.exceptions';
import { VideoProcessingService } from './video-processing.service';

const INVALID_VIDEO_PREFIX = `${VIDEO_FAILURE_REASONS.INVALID_VIDEO_FILE}: `;

/**
 * Consumer of `process-video` jobs. Thin: delegates to VideoProcessingService
 * and translates its outcome into queue semantics (retry vs. give up).
 */
@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessor.name);

  constructor(private readonly processingService: VideoProcessingService) {
    super();
  }

  async process(job: Job<ProcessVideoJobData>): Promise<void> {
    try {
      await this.processingService.process(job.data.videoId);
    } catch (error) {
      if (error instanceof InvalidVideoFileException) {
        // Deterministic failure: retrying the same file cannot succeed.
        throw new UnrecoverableError(`${INVALID_VIDEO_PREFIX}${error.message}`);
      }
      throw error;
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<ProcessVideoJobData> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;

    const invalidFile = error.message.startsWith(INVALID_VIDEO_PREFIX);
    const lastAttempt = job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!invalidFile && !lastAttempt) {
      this.logger.warn(
        `Video ${job.data.videoId} attempt ${job.attemptsMade} failed, will retry: ${error.message}`,
      );
      return;
    }

    const reason = invalidFile
      ? VIDEO_FAILURE_REASONS.INVALID_VIDEO_FILE
      : VIDEO_FAILURE_REASONS.PROCESSING_FAILED;
    // Background handler: log instead of rethrowing (would crash the worker).
    try {
      await this.processingService.markFailed(job.data.videoId, reason);
      this.logger.error(
        `Video ${job.data.videoId} failed (${reason}): ${error.message}`,
      );
    } catch (markError) {
      this.logger.error(
        `Could not mark video ${job.data.videoId} as failed`,
        markError instanceof Error ? markError.stack : String(markError),
      );
    }
  }
}
