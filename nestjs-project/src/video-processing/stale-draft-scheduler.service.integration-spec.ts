import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import queueConfig from '../config/queue.config';
import videosConfig from '../config/videos.config';
import {
  STALE_DRAFT_SCHEDULER_ID,
  VIDEO_MAINTENANCE_QUEUE,
} from '../queue/queue.constants';
import { QueueModule } from '../queue/queue.module';
import { StaleDraftSchedulerService } from './stale-draft-scheduler.service';

describe('StaleDraftSchedulerService (integration: Redis)', () => {
  const build = async (): Promise<TestingModule> => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, videosConfig],
        }),
        QueueModule,
      ],
      providers: [StaleDraftSchedulerService],
    }).compile();
    await module.init(); // runs onApplicationBootstrap
    return module;
  };

  let queue: Queue;

  it('registers a single stale-draft-sweeper scheduler, even across restarts', async () => {
    const first = await build();
    queue = first.get(getQueueToken(VIDEO_MAINTENANCE_QUEUE));
    await first.close();
    const second = await build();
    queue = second.get(getQueueToken(VIDEO_MAINTENANCE_QUEUE));

    const schedulers = await queue.getJobSchedulers();

    expect(schedulers).toHaveLength(1);
    expect(schedulers[0]).toMatchObject({
      key: STALE_DRAFT_SCHEDULER_ID,
      every: 3600000,
    });
    await queue.obliterate({ force: true });
    await second.close();
  });
});
