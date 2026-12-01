import { Module } from '@nestjs/common';
import { QueueModule } from '../queue/queue.module';
import { StorageModule } from '../storage/storage.module';
import { VideosModule } from '../videos/videos.module';
import { FfmpegService } from './ffmpeg/ffmpeg.service';
import { StaleDraftSchedulerService } from './stale-draft-scheduler.service';
import { StaleDraftSweeperService } from './stale-draft-sweeper.service';
import { StaleDraftProcessor } from './stale-draft.processor';
import { VideoProcessingService } from './video-processing.service';
import { VideoProcessor } from './video.processor';

// Everything the video worker runs: queue consumers and the services they
// delegate to. Imported only by WorkerModule (and by tests that need an
// in-process worker) — never by AppModule, so the API never consumes jobs.
@Module({
  imports: [VideosModule, StorageModule, QueueModule],
  providers: [
    FfmpegService,
    VideoProcessingService,
    VideoProcessor,
    StaleDraftSweeperService,
    StaleDraftProcessor,
    StaleDraftSchedulerService,
  ],
})
export class VideoProcessingModule {}
