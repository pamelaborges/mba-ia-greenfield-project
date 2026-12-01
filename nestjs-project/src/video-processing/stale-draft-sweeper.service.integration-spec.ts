import { randomUUID } from 'crypto';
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
import {
  StorageService,
  isNoSuchUploadError,
} from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { VideoStatus, buildSourceKey } from '../videos/videos.constants';
import { VideosModule } from '../videos/videos.module';
import { StaleDraftSweeperService } from './stale-draft-sweeper.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const HOUR_MS = 60 * 60 * 1000;

describe('StaleDraftSweeperService (integration: DB + MinIO)', () => {
  let module: TestingModule;
  let sweeper: StaleDraftSweeperService;
  let storage: StorageService;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channelId: string;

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
      providers: [StaleDraftSweeperService],
    }).compile();
    await module.init();

    sweeper = module.get(StaleDraftSweeperService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: `sweep_${randomUUID()}@example.com`,
      password: 'hashed',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'Sweep',
      nickname: `sw_${randomUUID().slice(0, 8)}`,
      user_id: user.id,
    });
    channelId = channel.id;
  });

  const createVideo = async (
    status: VideoStatus,
    ageHours: number,
  ): Promise<Video> => {
    const id = randomUUID();
    const sourceKey = buildSourceKey(id, 'mp4');
    const uploadId =
      status === VideoStatus.DRAFT
        ? await storage.createMultipartUpload(sourceKey, 'video/mp4')
        : null;
    await videoRepository.insert({
      id,
      public_id: randomUUID().slice(0, 11),
      channel_id: channelId,
      title: 'Draft',
      status,
      original_file_name: 'draft.mp4',
      content_type: 'video/mp4',
      file_size: 1024,
      source_key: sourceKey,
      upload_id: uploadId,
      part_size: 5 * 1024 * 1024,
      part_count: 1,
    });
    await dataSource.query(
      `UPDATE "videos" SET "created_at" = now() - make_interval(hours => $2) WHERE "id" = $1`,
      [id, ageHours],
    );
    return videoRepository.findOneByOrFail({ id });
  };

  it('fails abandoned drafts as UPLOAD_ABANDONED and aborts their multipart upload', async () => {
    const stale = await createVideo(VideoStatus.DRAFT, 25);

    const closed = await sweeper.sweep();

    expect(closed).toBe(1);
    const row = await videoRepository.findOneByOrFail({ id: stale.id });
    expect(row.status).toBe(VideoStatus.FAILED);
    expect(row.failure_reason).toBe('UPLOAD_ABANDONED');
    expect(row.upload_id).toBeNull();
    const error = await storage
      .listUploadedParts(stale.source_key, stale.upload_id!)
      .catch((e: unknown) => e);
    expect(isNoSuchUploadError(error)).toBe(true);
  });

  it('leaves recent drafts and non-draft videos untouched', async () => {
    const recent = await createVideo(VideoStatus.DRAFT, 1);
    const oldUploaded = await createVideo(VideoStatus.UPLOADED, 48);

    const closed = await sweeper.sweep();

    expect(closed).toBe(0);
    expect(
      (await videoRepository.findOneByOrFail({ id: recent.id })).status,
    ).toBe(VideoStatus.DRAFT);
    expect(
      (await videoRepository.findOneByOrFail({ id: oldUploaded.id })).status,
    ).toBe(VideoStatus.UPLOADED);
  });

  it('is idempotent, including when the multipart upload is already gone', async () => {
    const stale = await createVideo(VideoStatus.DRAFT, 30);
    await storage.abortMultipartUpload(stale.source_key, stale.upload_id!);

    expect(await sweeper.sweep(new Date(Date.now() + HOUR_MS))).toBe(1);
    expect(await sweeper.sweep()).toBe(0);
    expect(
      (await videoRepository.findOneByOrFail({ id: stale.id })).status,
    ).toBe(VideoStatus.FAILED);
  });
});
