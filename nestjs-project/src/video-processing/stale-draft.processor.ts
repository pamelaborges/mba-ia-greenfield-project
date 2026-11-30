import { Processor, WorkerHost } from '@nestjs/bullmq';
import { VIDEO_MAINTENANCE_QUEUE } from '../queue/queue.constants';
import { StaleDraftSweeperService } from './stale-draft-sweeper.service';

@Processor(VIDEO_MAINTENANCE_QUEUE)
export class StaleDraftProcessor extends WorkerHost {
  constructor(private readonly sweeper: StaleDraftSweeperService) {
    super();
  }

  async process(): Promise<{ closed: number }> {
    return { closed: await this.sweeper.sweep() };
  }
}
