import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import videosConfig from '../config/videos.config';
import { StorageService } from '../storage/storage.service';
import { Video } from '../videos/entities/video.entity';
import { VideoStatus } from '../videos/videos.constants';
import { FfmpegService } from './ffmpeg/ffmpeg.service';
import {
  VideoProcessingService,
  thumbnailOffset,
} from './video-processing.service';

describe('VideoProcessingService', () => {
  let service: VideoProcessingService;
  const repo = { findOne: jest.fn(), update: jest.fn() };
  const storage = { presignGetObject: jest.fn(), putObject: jest.fn() };
  const ffmpeg = { probe: jest.fn(), extractThumbnail: jest.fn() };
  const metadata = {
    width: 320,
    height: 240,
    videoCodec: 'h264',
    audioCodec: 'aac',
    bitRate: 1000,
    formatName: 'mp4',
    frameRate: 25,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    storage.presignGetObject.mockResolvedValue('http://minio:9000/signed');
    ffmpeg.probe.mockResolvedValue({ durationSeconds: 3, metadata });
    ffmpeg.extractThumbnail.mockResolvedValue(Buffer.from([0xff, 0xd8]));

    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingService,
        { provide: getRepositoryToken(Video), useValue: repo },
        { provide: StorageService, useValue: storage },
        { provide: FfmpegService, useValue: ffmpeg },
        {
          provide: videosConfig.KEY,
          useValue: { processingUrlTtlSeconds: 3600 },
        },
      ],
    }).compile();
    service = module.get(VideoProcessingService);
  });

  const video = (status: VideoStatus) => ({
    id: 'video-1',
    status,
    source_key: 'videos/video-1/original.mp4',
  });

  it('should move processing → ready with duration, metadata and thumbnail', async () => {
    repo.findOne.mockResolvedValue(video(VideoStatus.UPLOADED));

    await service.process('video-1');

    expect(repo.update.mock.calls).toEqual([
      [{ id: 'video-1' }, { status: VideoStatus.PROCESSING }],
      [
        { id: 'video-1' },
        {
          status: VideoStatus.READY,
          duration_seconds: 3,
          metadata,
          thumbnail_key: 'videos/video-1/thumbnail.jpg',
          failure_reason: null,
        },
      ],
    ]);
    expect(storage.presignGetObject).toHaveBeenCalledWith(
      'videos/video-1/original.mp4',
      { expiresIn: 3600, signer: 'internal' },
    );
    expect(ffmpeg.extractThumbnail).toHaveBeenCalledWith(
      'http://minio:9000/signed',
      1,
    );
    expect(storage.putObject).toHaveBeenCalledWith(
      'videos/video-1/thumbnail.jpg',
      expect.any(Buffer),
      'image/jpeg',
    );
  });

  it('should skip a video that is already ready (idempotent redelivery)', async () => {
    repo.findOne.mockResolvedValue(video(VideoStatus.READY));

    await service.process('video-1');

    expect(repo.update).not.toHaveBeenCalled();
    expect(ffmpeg.probe).not.toHaveBeenCalled();
  });

  it('should not write ready when probing fails', async () => {
    repo.findOne.mockResolvedValue(video(VideoStatus.UPLOADED));
    ffmpeg.probe.mockRejectedValue(new Error('network'));

    await expect(service.process('video-1')).rejects.toThrow('network');
    expect(repo.update).toHaveBeenCalledTimes(1);
  });

  it('thumbnailOffset uses 1 s or half of a shorter video', () => {
    expect(thumbnailOffset(10)).toBe(1);
    expect(thumbnailOffset(1)).toBe(0.5);
  });

  it('markFailed never downgrades a ready video', async () => {
    await service.markFailed('video-1', 'PROCESSING_FAILED');

    expect(repo.update).toHaveBeenCalledWith(
      { id: 'video-1', status: expect.objectContaining({ _type: 'not' }) },
      { status: VideoStatus.FAILED, failure_reason: 'PROCESSING_FAILED' },
    );
  });
});
