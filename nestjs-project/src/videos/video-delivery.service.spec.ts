import { Test } from '@nestjs/testing';
import videosConfig from '../config/videos.config';
import { StorageService } from '../storage/storage.service';
import { VideoNotReadyException } from './exceptions/video.exceptions';
import {
  VideoDeliveryService,
  buildAttachmentDisposition,
} from './video-delivery.service';
import { VideoStatus } from './videos.constants';
import { VideosService } from './videos.service';

describe('VideoDeliveryService', () => {
  let service: VideoDeliveryService;
  const videosService = { findOwnedOrFail: jest.fn() };
  const storage = { presignGetObject: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    storage.presignGetObject.mockResolvedValue('http://storage/signed');
    const module = await Test.createTestingModule({
      providers: [
        VideoDeliveryService,
        { provide: VideosService, useValue: videosService },
        { provide: StorageService, useValue: storage },
        { provide: videosConfig.KEY, useValue: { deliveryUrlTtlSeconds: 300 } },
      ],
    }).compile();
    service = module.get(VideoDeliveryService);
  });

  const video = (status: VideoStatus) => ({
    status,
    source_key: 'videos/v/original.mp4',
    thumbnail_key:
      status === VideoStatus.READY ? 'videos/v/thumbnail.jpg' : null,
    original_file_name: 'aula final.mp4',
  });

  it.each([VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.FAILED])(
    'should refuse to stream a %s video',
    async (status) => {
      videosService.findOwnedOrFail.mockResolvedValue(video(status));

      await expect(service.getStreamUrl('pub', 'user')).rejects.toBeInstanceOf(
        VideoNotReadyException,
      );
      expect(storage.presignGetObject).not.toHaveBeenCalled();
    },
  );

  it('should presign the original for streaming without a disposition', async () => {
    videosService.findOwnedOrFail.mockResolvedValue(video(VideoStatus.READY));

    await service.getStreamUrl('pub', 'user');

    expect(storage.presignGetObject).toHaveBeenCalledWith(
      'videos/v/original.mp4',
      {
        expiresIn: 300,
        signer: 'public',
        contentDisposition: undefined,
      },
    );
  });

  it('should presign the original as an attachment for download', async () => {
    videosService.findOwnedOrFail.mockResolvedValue(video(VideoStatus.READY));

    await service.getDownloadUrl('pub', 'user');

    expect(storage.presignGetObject).toHaveBeenCalledWith(
      'videos/v/original.mp4',
      expect.objectContaining({
        contentDisposition: expect.stringContaining(
          'attachment; filename="aula final.mp4"',
        ),
      }),
    );
  });

  it('should presign the thumbnail key', async () => {
    videosService.findOwnedOrFail.mockResolvedValue(video(VideoStatus.READY));

    await service.getThumbnailUrl('pub', 'user');

    expect(storage.presignGetObject).toHaveBeenCalledWith(
      'videos/v/thumbnail.jpg',
      expect.anything(),
    );
  });

  describe('buildAttachmentDisposition', () => {
    it('should strip quotes, backslashes and control characters', () => {
      expect(buildAttachmentDisposition('a"b\\c\r\nd.mp4')).toBe(
        `attachment; filename="abcd.mp4"; filename*=UTF-8''abcd.mp4`,
      );
    });

    it('should keep an ASCII fallback plus the UTF-8 name for non-ASCII names', () => {
      expect(buildAttachmentDisposition('aula ção.mp4')).toBe(
        `attachment; filename="aula __o.mp4"; filename*=UTF-8''aula%20%C3%A7%C3%A3o.mp4`,
      );
    });
  });
});
