import { Test } from '@nestjs/testing';
import { VideoProcessingModule } from './video-processing/video-processing.module';
import { WorkerModule } from './worker.module';

describe('WorkerModule', () => {
  it('should compile the standalone worker context', async () => {
    const module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();

    expect(module.get(VideoProcessingModule)).toBeInstanceOf(
      VideoProcessingModule,
    );
    await module.close();
  }, 30000);
});
