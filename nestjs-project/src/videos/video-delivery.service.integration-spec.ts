import { randomBytes, randomUUID } from 'crypto';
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
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video } from './entities/video.entity';
import { VideoDeliveryService } from './video-delivery.service';
import {
  VideoStatus,
  buildSourceKey,
  buildThumbnailKey,
} from './videos.constants';
import { VideosModule } from './videos.module';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('VideoDeliveryService (integration: DB + MinIO)', () => {
  let module: TestingModule;
  let delivery: VideoDeliveryService;
  let storage: StorageService;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let userId: string;
  let publicId: string;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, queueConfig, videosConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideosModule,
      ],
    }).compile();
    await module.init();

    delivery = module.get(VideoDeliveryService);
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
      email: `deliver_${randomUUID()}@example.com`,
      password: 'hashed',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'Deliver',
      nickname: `dl_${randomUUID().slice(0, 8)}`,
      user_id: user.id,
    });
    userId = user.id;

    const id = randomUUID();
    const sourceKey = buildSourceKey(id, 'mp4');
    const thumbnailKey = buildThumbnailKey(id);
    await storage.putObject(sourceKey, randomBytes(4096), 'video/mp4');
    await storage.putObject(
      thumbnailKey,
      Buffer.from([0xff, 0xd8, 0xff]),
      'image/jpeg',
    );
    publicId = randomUUID().slice(0, 11);
    await videoRepository.insert({
      id,
      public_id: publicId,
      channel_id: channel.id,
      title: 'Aula',
      status: VideoStatus.READY,
      original_file_name: 'aula.mp4',
      content_type: 'video/mp4',
      file_size: 4096,
      source_key: sourceKey,
      upload_id: null,
      part_size: 5242880,
      part_count: 1,
      thumbnail_key: thumbnailKey,
    });
  });

  it('stream URL serves a Range request with 206', async () => {
    const url = await delivery.getStreamUrl(publicId, userId);

    const res = await fetch(url, { headers: { Range: 'bytes=0-1023' } });

    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 0-1023/4096');
    expect((await res.arrayBuffer()).byteLength).toBe(1024);
  });

  it('download URL is served as an attachment with the original name', async () => {
    const url = await delivery.getDownloadUrl(publicId, userId);

    const res = await fetch(url);

    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain(
      'attachment; filename="aula.mp4"',
    );
  });

  it('thumbnail URL is served as image/jpeg', async () => {
    const url = await delivery.getThumbnailUrl(publicId, userId);

    const res = await fetch(url);

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
  });
});
