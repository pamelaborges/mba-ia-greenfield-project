import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import {
  QUEUE_JOBS,
  VIDEO_PROCESSING_JOB_OPTIONS,
  VIDEO_PROCESSING_QUEUE,
  type ProcessVideoJobData,
} from '../queue/queue.constants';

@Injectable()
export class VideoProcessingProducer {
  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly queue: Queue<ProcessVideoJobData>,
  ) {}

  // jobId = videoId makes enqueueing idempotent (at-least-once producer).
  async enqueue(videoId: string): Promise<void> {
    await this.queue.add(
      QUEUE_JOBS.PROCESS_VIDEO,
      { videoId },
      { jobId: videoId, ...VIDEO_PROCESSING_JOB_OPTIONS },
    );
  }
}
