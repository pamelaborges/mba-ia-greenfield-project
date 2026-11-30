import { randomBytes, randomUUID } from 'crypto';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule, getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import videosConfig from '../config/videos.config';
import { StorageService, isNoSuchUploadError } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video } from './entities/video.entity';
import { VideoStatus } from './videos.constants';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const MIB = 1024 * 1024;

describe('VideosService (integration)', () => {
  let module: TestingModule;
  let service: VideosService;
  let storage: StorageService;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let userId: string;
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
      ],
    }).compile();
    await module.init();

    service = module.get(VideosService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
    videoRepository = module.get(getRepositoryToken(Video));
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: `uploader_${randomUUID()}@example.com`,
      password: 'hashed',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'Uploader',
      nickname: `up_${randomUUID().slice(0, 8)}`,
      user_id: user.id,
    });
    userId = user.id;
    channelId = channel.id;
  });

  describe('initiateUpload', () => {
    it('persists a draft with the multipart upload id before any byte is sent', async () => {
      const session = await service.initiateUpload(userId, {
        fileName: 'aula.mp4',
        fileSize: 12 * MIB,
        contentType: 'video/mp4',
      });

      const row = await videoRepository.findOneByOrFail({
        public_id: session.video.public_id,
      });
      expect(row.status).toBe(VideoStatus.DRAFT);
      expect(row.channel_id).toBe(channelId);
      expect(row.upload_id).toBeTruthy();
      expect(row.part_size).toBe(5 * MIB);
      expect(row.part_count).toBe(3);
      expect(row.source_key).toBe(`videos/${row.id}/original.mp4`);
      expect(session.parts).toHaveLength(3);
    });

    it('returns part URLs that accept a plain PUT to the storage', async () => {
      const session = await service.initiateUpload(userId, {
        fileName: 'aula.mp4',
        fileSize: 5 * MIB + 10,
        contentType: 'video/mp4',
      });

      const responses = await Promise.all([
        fetch(session.parts[0].url, {
          method: 'PUT',
          body: new Uint8Array(randomBytes(5 * MIB)),
        }),
        fetch(session.parts[1].url, {
          method: 'PUT',
          body: new Uint8Array(randomBytes(10)),
        }),
      ]);

      expect(responses.map((r) => r.status)).toEqual([200, 200]);
      const parts = await storage.listUploadedParts(
        session.video.source_key,
        session.video.upload_id!,
      );
      expect(parts.map((p) => p.partNumber)).toEqual([1, 2]);
    });

    it('aborts the multipart upload when the draft insert fails (compensation)', async () => {
      const createSpy = jest.spyOn(storage, 'createMultipartUpload');
      const insertSpy = jest
        .spyOn(videoRepository, 'insert')
        .mockRejectedValueOnce(new Error('insert failed'));

      await expect(
        service.initiateUpload(userId, {
          fileName: 'aula.mp4',
          fileSize: MIB,
          contentType: 'video/mp4',
        }),
      ).rejects.toThrow('insert failed');

      const [key] = createSpy.mock.calls[0];
      const uploadId = await createSpy.mock.results[0].value;
      const error = await storage
        .listUploadedParts(key, uploadId)
        .catch((e: unknown) => e);
      expect(isNoSuchUploadError(error)).toBe(true);
      expect(await videoRepository.count()).toBe(0);

      createSpy.mockRestore();
      insertSpy.mockRestore();
    });
  });

  describe('getUploadSession', () => {
    it('lists received parts and presigns only the missing ones', async () => {
      const session = await service.initiateUpload(userId, {
        fileName: 'aula.mp4',
        fileSize: 10 * MIB + 10,
        contentType: 'video/mp4',
      });
      await fetch(session.parts[0].url, {
        method: 'PUT',
        body: new Uint8Array(randomBytes(5 * MIB)),
      });

      const progress = await service.getUploadSession(
        session.video.public_id,
        userId,
      );

      expect(progress.uploadedParts).toEqual([1]);
      expect(progress.parts.map((p) => p.partNumber)).toEqual([2, 3]);
    });

    it('does not find a video owned by another user', async () => {
      const session = await service.initiateUpload(userId, {
        fileName: 'aula.mp4',
        fileSize: MIB,
        contentType: 'video/mp4',
      });

      await expect(
        service.getUploadSession(session.video.public_id, randomUUID()),
      ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_FOUND' });
    });
  });
});
