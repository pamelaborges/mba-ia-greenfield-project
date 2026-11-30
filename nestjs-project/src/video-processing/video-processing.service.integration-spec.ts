import { randomUUID } from 'crypto';
import { readFile, rm } from 'fs/promises';
import { dirname } from 'path';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import videosConfig from '../config/videos.config';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { generateFakeVideo, generateSampleVideo } from '../test/video-fixtures';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { VideoStatus, buildSourceKey } from '../videos/videos.constants';
import { VideosModule } from '../videos/videos.module';
import { FfmpegService } from './ffmpeg/ffmpeg.service';
import { InvalidVideoFileException } from './video-processing.exceptions';
import { VideoProcessingService } from './video-processing.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('VideoProcessingService (integration: DB + MinIO + FFmpeg)', () => {
  let module: TestingModule;
  let service: VideoProcessingService;
  let storage: StorageService;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channelId: string;
  let sample: Buffer;
  let fake: Buffer;
  const tmpDirs: string[] = [];

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, queueConfig, videosConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideosModule,
        StorageModule,
      ],
      providers: [FfmpegService, VideoProcessingService],
    }).compile();
    await module.init();

    service = module.get(VideoProcessingService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);

    const samplePath = await generateSampleVideo({ durationSeconds: 3 });
    const fakePath = await generateFakeVideo();
    tmpDirs.push(dirname(samplePath), dirname(fakePath));
    sample = await readFile(samplePath);
    fake = await readFile(fakePath);
  }, 60000);

  afterAll(async () => {
    await Promise.all(
      tmpDirs.map((d) => rm(d, { recursive: true, force: true })),
    );
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: `worker_${randomUUID()}@example.com`,
      password: 'hashed',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'Worker',
      nickname: `wk_${randomUUID().slice(0, 8)}`,
      user_id: user.id,
    });
    channelId = channel.id;
  });

  const uploadedVideo = async (content: Buffer): Promise<Video> => {
    const id = randomUUID();
    const sourceKey = buildSourceKey(id, 'mp4');
    await storage.putObject(sourceKey, content, 'video/mp4');
    await videoRepository.insert({
      id,
      public_id: randomUUID().slice(0, 11),
      channel_id: channelId,
      title: 'Sample',
      status: VideoStatus.UPLOADED,
      original_file_name: 'sample.mp4',
      content_type: 'video/mp4',
      file_size: content.length,
      source_key: sourceKey,
      upload_id: null,
      part_size: 5 * 1024 * 1024,
      part_count: 1,
    });
    return videoRepository.findOneByOrFail({ id });
  };

  it('turns an uploaded video into ready with duration, metadata and a thumbnail', async () => {
    const video = await uploadedVideo(sample);

    await service.process(video.id);

    const row = await videoRepository.findOneByOrFail({ id: video.id });
    expect(row.status).toBe(VideoStatus.READY);
    expect(row.duration_seconds).toBeGreaterThanOrEqual(2.9);
    expect(row.duration_seconds).toBeLessThanOrEqual(3.1);
    expect(row.metadata).toMatchObject({ width: 320, height: 240 });
    expect(row.thumbnail_key).toBe(`videos/${video.id}/thumbnail.jpg`);
    expect(await storage.headObject(row.thumbnail_key!)).toMatchObject({
      contentType: 'image/jpeg',
    });
  }, 60000);

  it('rejects a source that is not a video with InvalidVideoFileException', async () => {
    const video = await uploadedVideo(fake);

    await expect(service.process(video.id)).rejects.toBeInstanceOf(
      InvalidVideoFileException,
    );
    const row = await videoRepository.findOneByOrFail({ id: video.id });
    expect(row.status).toBe(VideoStatus.PROCESSING);
  }, 60000);

  it('markFailed records the reason but never downgrades a ready video', async () => {
    const pending = await uploadedVideo(sample);
    const ready = await uploadedVideo(sample);
    await videoRepository.update(
      { id: ready.id },
      { status: VideoStatus.READY },
    );

    await service.markFailed(pending.id, 'PROCESSING_FAILED');
    await service.markFailed(ready.id, 'PROCESSING_FAILED');

    expect(
      await videoRepository.findOneByOrFail({ id: pending.id }),
    ).toMatchObject({
      status: VideoStatus.FAILED,
      failure_reason: 'PROCESSING_FAILED',
    });
    expect(
      (await videoRepository.findOneByOrFail({ id: ready.id })).status,
    ).toBe(VideoStatus.READY);
  });
});
