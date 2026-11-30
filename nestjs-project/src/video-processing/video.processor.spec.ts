import { Test } from '@nestjs/testing';
import { UnrecoverableError, type Job } from 'bullmq';
import { InvalidVideoFileException } from './video-processing.exceptions';
import { VideoProcessingService } from './video-processing.service';
import { VideoProcessor } from './video.processor';

describe('VideoProcessor', () => {
  let processor: VideoProcessor;
  const service = { process: jest.fn(), markFailed: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessor,
        { provide: VideoProcessingService, useValue: service },
      ],
    }).compile();
    processor = module.get(VideoProcessor);
  });

  const job = (attemptsMade: number, attempts = 3) =>
    ({
      data: { videoId: 'video-1' },
      attemptsMade,
      opts: { attempts },
    }) as unknown as Job<{ videoId: string }>;

  it('should turn an invalid file into an UnrecoverableError', async () => {
    service.process.mockRejectedValue(new InvalidVideoFileException('bad'));

    await expect(processor.process(job(0))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });

  it('should rethrow transient errors so BullMQ retries', async () => {
    const transient = new Error('connection reset');
    service.process.mockRejectedValue(transient);

    await expect(processor.process(job(0))).rejects.toBe(transient);
  });

  it('should not mark failed before the last attempt', async () => {
    await processor.onFailed(job(1), new Error('connection reset'));

    expect(service.markFailed).not.toHaveBeenCalled();
  });

  it('should mark PROCESSING_FAILED on the last attempt', async () => {
    await processor.onFailed(job(3), new Error('connection reset'));

    expect(service.markFailed).toHaveBeenCalledWith(
      'video-1',
      'PROCESSING_FAILED',
    );
  });

  it('should mark INVALID_VIDEO_FILE immediately for an unrecoverable invalid file', async () => {
    let thrown: Error = new Error();
    service.process.mockRejectedValue(new InvalidVideoFileException('bad'));
    await processor.process(job(0)).catch((e: Error) => (thrown = e));

    await processor.onFailed(job(1), thrown);

    expect(service.markFailed).toHaveBeenCalledWith(
      'video-1',
      'INVALID_VIDEO_FILE',
    );
  });

  it('should log, not throw, when marking the failure itself fails', async () => {
    service.markFailed.mockRejectedValue(new Error('db down'));

    await expect(
      processor.onFailed(job(3), new Error('boom')),
    ).resolves.toBeUndefined();
  });
});
