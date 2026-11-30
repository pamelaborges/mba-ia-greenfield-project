import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Queue } from 'bullmq';
import videosConfig from '../config/videos.config';
import {
  QUEUE_JOBS,
  STALE_DRAFT_SCHEDULER_ID,
  VIDEO_MAINTENANCE_QUEUE,
} from '../queue/queue.constants';

/** Registers the repeatable sweep job; upsert keeps a single scheduler. */
@Injectable()
export class StaleDraftSchedulerService implements OnApplicationBootstrap {
  constructor(
    @InjectQueue(VIDEO_MAINTENANCE_QUEUE) private readonly queue: Queue,
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      STALE_DRAFT_SCHEDULER_ID,
      { every: this.config.draftSweepIntervalMs },
      { name: QUEUE_JOBS.SWEEP_STALE_DRAFTS, data: {} },
    );
  }
}
