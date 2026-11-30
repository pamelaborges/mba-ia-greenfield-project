import { randomUUID } from 'crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Queue } from 'bullmq';
import queueConfig from '../config/queue.config';
import {
  QUEUE_JOBS,
  VIDEO_PROCESSING_QUEUE,
} from '../queue/queue.constants';
import { QueueModule } from '../queue/queue.module';
import { VideoProcessingProducer } from './video-processing.producer';

describe('VideoProcessingProducer (integration)', () => {
  let module: TestingModule;
  let producer: VideoProcessingProducer;
  let queue: Queue;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
        QueueModule,
      ],
      providers: [VideoProcessingProducer],
    }).compile();

    producer = module.get(VideoProcessingProducer);
    queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  it('enqueues process-video with jobId = videoId and the retry policy', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);

    const job = await queue.getJob(videoId);
    expect(job).toBeDefined();
    expect(job!.name).toBe(QUEUE_JOBS.PROCESS_VIDEO);
    expect(job!.data).toEqual({ videoId });
    expect(job!.opts.attempts).toBe(3);
    expect(job!.opts.backoff).toEqual({ type: 'exponential', delay: 5000 });
  });

  it('keeps a single job when the same video is enqueued twice', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);
    await producer.enqueue(videoId);

    expect(await queue.getJobCountByTypes('waiting', 'delayed')).toBe(1);
  });

  it('stores jobs under the test prefix, isolated from the worker prefix', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);

    const workerPrefixQueue = new Queue(VIDEO_PROCESSING_QUEUE, {
      connection: queue.opts.connection,
      prefix: 'streamtube',
    });
    try {
      expect(queue.opts.prefix).toBe('streamtube-test');
      expect(queue.toKey(videoId)).toBe(
        `streamtube-test:${VIDEO_PROCESSING_QUEUE}:${videoId}`,
      );
      expect(await queue.getJob(videoId)).toBeDefined();
      expect(await workerPrefixQueue.getJob(videoId)).toBeUndefined();
    } finally {
      await workerPrefixQueue.close();
    }
  });
});
