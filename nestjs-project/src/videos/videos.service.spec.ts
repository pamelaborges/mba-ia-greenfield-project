import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import videosConfig from '../config/videos.config';
import { StorageService } from '../storage/storage.service';
import { Video } from './entities/video.entity';
import {
  FileTooLargeException,
  UnsupportedVideoTypeException,
} from './exceptions/video.exceptions';
import { VideoStatus } from './videos.constants';
import { VideosService } from './videos.service';

const MIB = 1024 * 1024;

const uniqueViolation = (column: string): QueryFailedError =>
  Object.assign(new QueryFailedError('INSERT', [], new Error('dup')), {
    code: '23505',
    detail: `Key (${column})=(x) already exists.`,
  });

describe('VideosService', () => {
  let service: VideosService;
  const videoRepository = {
    create: jest.fn((fields: Partial<Video>) => ({ ...fields })),
    insert: jest.fn(),
    findOneByOrFail: jest.fn(),
  };
  const channelsService = { findByUserId: jest.fn() };
  const storage = {
    createMultipartUpload: jest.fn(),
    abortMultipartUpload: jest.fn(),
    presignUploadPart: jest.fn(),
  };
  const config = {
    maxFileSizeBytes: 10 * 1024 * MIB,
    uploadPartSizeBytes: 5 * MIB,
    allowedContentTypes: ['video/mp4', 'video/webm'],
    uploadUrlTtlSeconds: 600,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    channelsService.findByUserId.mockResolvedValue({ id: 'channel-1' });
    storage.createMultipartUpload.mockResolvedValue('upload-1');
    storage.presignUploadPart.mockImplementation(
      (_key: string, _id: string, n: number) => Promise.resolve(`https://s3/part-${n}`),
    );
    videoRepository.insert.mockResolvedValue(undefined);
    videoRepository.findOneByOrFail.mockImplementation(({ id }) =>
      Promise.resolve({
        ...videoRepository.create.mock.results.at(-1)!.value,
        id,
      }),
    );

    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: getRepositoryToken(Video), useValue: videoRepository },
        { provide: ChannelsService, useValue: channelsService },
        { provide: StorageService, useValue: storage },
        { provide: videosConfig.KEY, useValue: config },
      ],
    }).compile();
    service = module.get(VideosService);
  });

  const dto = (overrides = {}) => ({
    fileName: 'Minha Aula.mp4',
    fileSize: 12 * MIB,
    contentType: 'video/mp4',
    ...overrides,
  });

  describe('initiateUpload', () => {
    it('should reject files above the size limit without opening an upload', async () => {
      await expect(
        service.initiateUpload('user-1', dto({ fileSize: config.maxFileSizeBytes + 1 })),
      ).rejects.toBeInstanceOf(FileTooLargeException);
      expect(storage.createMultipartUpload).not.toHaveBeenCalled();
      expect(videoRepository.insert).not.toHaveBeenCalled();
    });

    it('should reject content types outside the allowlist', async () => {
      await expect(
        service.initiateUpload('user-1', dto({ contentType: 'application/pdf' })),
      ).rejects.toBeInstanceOf(UnsupportedVideoTypeException);
    });

    it('should reject a known video type disabled by configuration', async () => {
      await expect(
        service.initiateUpload('user-1', dto({ contentType: 'video/quicktime' })),
      ).rejects.toBeInstanceOf(UnsupportedVideoTypeException);
    });

    it('should create a draft with ceil(fileSize / partSize) presigned parts', async () => {
      const session = await service.initiateUpload('user-1', dto());

      expect(session.video.status).toBe(VideoStatus.DRAFT);
      expect(session.video.part_count).toBe(3);
      expect(session.video.title).toBe('Minha Aula');
      expect(session.video.channel_id).toBe('channel-1');
      expect(session.video.source_key).toMatch(/^videos\/[0-9a-f-]{36}\/original\.mp4$/);
      expect(session.parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);
      expect(storage.presignUploadPart).toHaveBeenCalledWith(
        session.video.source_key,
        'upload-1',
        1,
        600,
      );
    });

    it('should keep an explicit title', async () => {
      const session = await service.initiateUpload('user-1', dto({ title: 'Outro' }));

      expect(session.video.title).toBe('Outro');
    });

    it('should retry with a new public id on a public_id collision', async () => {
      videoRepository.insert
        .mockRejectedValueOnce(uniqueViolation('public_id'))
        .mockResolvedValueOnce(undefined);

      await service.initiateUpload('user-1', dto());

      expect(videoRepository.insert).toHaveBeenCalledTimes(2);
      const [first, second] = videoRepository.insert.mock.calls.map((c) => c[0]);
      expect(first.public_id).not.toBe(second.public_id);
    });

    it('should abort the multipart upload when the draft cannot be inserted', async () => {
      const failure = new Error('db down');
      videoRepository.insert.mockRejectedValue(failure);

      await expect(service.initiateUpload('user-1', dto())).rejects.toBe(failure);
      expect(storage.abortMultipartUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^videos\/.+\/original\.mp4$/),
        'upload-1',
      );
    });
  });
});
