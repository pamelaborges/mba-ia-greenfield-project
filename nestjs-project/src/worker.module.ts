import { Module } from '@nestjs/common';
import {
  createRootConfigModule,
  createRootTypeOrmModule,
} from './config/root-modules';
import { UsersModule } from './users/users.module';
import { VideoProcessingModule } from './video-processing/video-processing.module';

// Root module of the standalone video worker process (TD-06): same config,
// database and storage wiring as the API, no HTTP server.
@Module({
  imports: [
    createRootConfigModule(),
    createRootTypeOrmModule(),
    // With autoLoadEntities the entity graph must be complete: Channel → User.
    UsersModule,
    VideoProcessingModule,
  ],
})
export class WorkerModule {}
