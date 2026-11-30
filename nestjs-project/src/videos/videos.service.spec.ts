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
  UploadIncompleteException,
  UploadSizeMismatchException,
  VideoNotFoundException,
  VideoNotInDraftException,
} from './exceptions/video.exceptions';
import { VideoStatus } from './videos.constants';
import { VideoProcessingProducer } from './video-processing.producer';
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
    findOne: jest.fn(),
    update: jest.fn(),
  };
  const producer = { enqueue: jest.fn() };
  const channelsService = { findByUserId: jest.fn() };
  const storage = {
    createMultipartUpload: jest.fn(),
    abortMultipartUpload: jest.fn(),
    presignUploadPart: jest.fn(),
    listUploadedParts: jest.fn(),
    completeMultipartUpload: jest.fn(),
    headObject: jest.fn(),
    deleteObject: jest.fn(),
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
      (_key: string, _id: string, n: number) =>
        Promise.resolve(`https://s3/part-${n}`),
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
        { provide: VideoProcessingProducer, useValue: producer },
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
        service.initiateUpload(
          'user-1',
          dto({ fileSize: config.maxFileSizeBytes + 1 }),
        ),
      ).rejects.toBeInstanceOf(FileTooLargeException);
      expect(storage.createMultipartUpload).not.toHaveBeenCalled();
      expect(videoRepository.insert).not.toHaveBeenCalled();
    });

    it('should reject content types outside the allowlist', async () => {
      await expect(
        service.initiateUpload(
          'user-1',
          dto({ contentType: 'application/pdf' }),
        ),
      ).rejects.toBeInstanceOf(UnsupportedVideoTypeException);
    });

    it('should reject a known video type disabled by configuration', async () => {
      await expect(
        service.initiateUpload(
          'user-1',
          dto({ contentType: 'video/quicktime' }),
        ),
      ).rejects.toBeInstanceOf(UnsupportedVideoTypeException);
    });

    it('should create a draft with ceil(fileSize / partSize) presigned parts', async () => {
      const session = await service.initiateUpload('user-1', dto());

      expect(session.video.status).toBe(VideoStatus.DRAFT);
      expect(session.video.part_count).toBe(3);
      expect(session.video.title).toBe('Minha Aula');
      expect(session.video.channel_id).toBe('channel-1');
      expect(session.video.source_key).toMatch(
        /^videos\/[0-9a-f-]{36}\/original\.mp4$/,
      );
      expect(session.parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);
      expect(storage.presignUploadPart).toHaveBeenCalledWith(
        session.video.source_key,
        'upload-1',
        1,
        600,
      );
    });

    it('should keep an explicit title', async () => {
      const session = await service.initiateUpload(
        'user-1',
        dto({ title: 'Outro' }),
      );

      expect(session.video.title).toBe('Outro');
    });

    it('should retry with a new public id on a public_id collision', async () => {
      videoRepository.insert
        .mockRejectedValueOnce(uniqueViolation('public_id'))
        .mockResolvedValueOnce(undefined);

      await service.initiateUpload('user-1', dto());

      expect(videoRepository.insert).toHaveBeenCalledTimes(2);
      const [first, second] = videoRepository.insert.mock.calls.map(
        (c) => c[0],
      );
      expect(first.public_id).not.toBe(second.public_id);
    });

    it('should abort the multipart upload when the draft cannot be inserted', async () => {
      const failure = new Error('db down');
      videoRepository.insert.mockRejectedValue(failure);

      await expect(service.initiateUpload('user-1', dto())).rejects.toBe(
        failure,
      );
      expect(storage.abortMultipartUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^videos\/.+\/original\.mp4$/),
        'upload-1',
      );
    });
  });

  const draftVideo = (overrides: Partial<Video> = {}): Partial<Video> => ({
    id: 'video-1',
    public_id: 'pub12345678',
    status: VideoStatus.DRAFT,
    source_key: 'videos/video-1/original.mp4',
    upload_id: 'upload-1',
    part_size: 5 * MIB,
    part_count: 3,
    ...overrides,
  });

  describe('findOwnedOrFail', () => {
    it('should scope the lookup to the caller channel', async () => {
      videoRepository.findOne.mockResolvedValue(draftVideo());

      await service.findOwnedOrFail('pub12345678', 'user-1');

      expect(videoRepository.findOne).toHaveBeenCalledWith({
        where: { public_id: 'pub12345678', channel: { user_id: 'user-1' } },
      });
    });

    it('should throw VideoNotFoundException for a missing or foreign video', async () => {
      videoRepository.findOne.mockResolvedValue(null);

      await expect(
        service.findOwnedOrFail('pub12345678', 'other-user'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });
  });

  describe('getUploadSession', () => {
    it('should presign only the parts the storage has not received', async () => {
      videoRepository.findOne.mockResolvedValue(draftVideo());
      storage.listUploadedParts.mockResolvedValue([
        { partNumber: 1, etag: '"a"', size: 5 * MIB },
      ]);

      const progress = await service.getUploadSession('pub12345678', 'user-1');

      expect(progress.uploadedParts).toEqual([1]);
      expect(progress.parts.map((p) => p.partNumber)).toEqual([2, 3]);
      expect(storage.presignUploadPart).toHaveBeenCalledTimes(2);
    });

    it('should reject a video that is no longer a draft', async () => {
      videoRepository.findOne.mockResolvedValue(
        draftVideo({ status: VideoStatus.UPLOADED, upload_id: null }),
      );

      await expect(
        service.getUploadSession('pub12345678', 'user-1'),
      ).rejects.toBeInstanceOf(VideoNotInDraftException);
      expect(storage.listUploadedParts).not.toHaveBeenCalled();
    });
  });

  describe('completeUpload', () => {
    const threeParts = [1, 2, 3].map((n) => ({
      partNumber: n,
      etag: `"e${n}"`,
      size: 5 * MIB,
    }));

    beforeEach(() => {
      videoRepository.findOne.mockResolvedValue(
        draftVideo({ file_size: 12 * MIB }),
      );
      storage.listUploadedParts.mockResolvedValue(threeParts);
      storage.headObject.mockResolvedValue({
        contentLength: 12 * MIB,
        contentType: 'video/mp4',
      });
    });

    it('should complete, mark uploaded and enqueue processing', async () => {
      const video = await service.completeUpload('pub12345678', 'user-1');

      expect(storage.completeMultipartUpload).toHaveBeenCalledWith(
        'videos/video-1/original.mp4',
        'upload-1',
        threeParts,
      );
      expect(videoRepository.update).toHaveBeenCalledWith(
        { id: 'video-1' },
        { status: VideoStatus.UPLOADED, upload_id: null },
      );
      expect(producer.enqueue).toHaveBeenCalledWith('video-1');
      expect(video.status).toBe(VideoStatus.UPLOADED);
    });

    it('should reject with UPLOAD_INCOMPLETE when parts are missing', async () => {
      storage.listUploadedParts.mockResolvedValue(threeParts.slice(0, 2));

      await expect(
        service.completeUpload('pub12345678', 'user-1'),
      ).rejects.toBeInstanceOf(UploadIncompleteException);
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(videoRepository.update).not.toHaveBeenCalled();
    });

    it('should fail the video and delete the object on a size mismatch', async () => {
      storage.headObject.mockResolvedValue({
        contentLength: 12 * MIB - 1,
        contentType: 'video/mp4',
      });

      await expect(
        service.completeUpload('pub12345678', 'user-1'),
      ).rejects.toBeInstanceOf(UploadSizeMismatchException);
      expect(storage.deleteObject).toHaveBeenCalledWith(
        'videos/video-1/original.mp4',
      );
      expect(videoRepository.update).toHaveBeenCalledWith(
        { id: 'video-1' },
        {
          status: VideoStatus.FAILED,
          failure_reason: 'UPLOAD_SIZE_MISMATCH',
          upload_id: null,
        },
      );
      expect(producer.enqueue).not.toHaveBeenCalled();
    });

    it('should treat EntityTooSmall from the storage as a size mismatch', async () => {
      storage.completeMultipartUpload.mockRejectedValueOnce(
        Object.assign(new Error('too small'), { name: 'EntityTooSmall' }),
      );

      await expect(
        service.completeUpload('pub12345678', 'user-1'),
      ).rejects.toBeInstanceOf(UploadSizeMismatchException);
      expect(storage.abortMultipartUpload).toHaveBeenCalledWith(
        'videos/video-1/original.mp4',
        'upload-1',
      );
    });

    it('should only re-enqueue when the video is already uploaded', async () => {
      videoRepository.findOne.mockResolvedValue(
        draftVideo({ status: VideoStatus.UPLOADED, upload_id: null }),
      );

      const video = await service.completeUpload('pub12345678', 'user-1');

      expect(producer.enqueue).toHaveBeenCalledWith('video-1');
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(video.status).toBe(VideoStatus.UPLOADED);
    });

    it.each([VideoStatus.PROCESSING, VideoStatus.READY, VideoStatus.FAILED])(
      'should reject with VIDEO_NOT_IN_DRAFT when the video is %s',
      async (status) => {
        videoRepository.findOne.mockResolvedValue(draftVideo({ status }));

        await expect(
          service.completeUpload('pub12345678', 'user-1'),
        ).rejects.toBeInstanceOf(VideoNotInDraftException);
      },
    );
  });
});
