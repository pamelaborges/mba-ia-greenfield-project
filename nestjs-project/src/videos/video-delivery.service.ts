import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import videosConfig from '../config/videos.config';
import { StorageService } from '../storage/storage.service';
import type { Video } from './entities/video.entity';
import { VideoNotReadyException } from './exceptions/video.exceptions';
import { VideoStatus } from './videos.constants';
import { VideosService } from './videos.service';

// Strips characters that would break or inject into the header value.
export function buildAttachmentDisposition(fileName: string): string {
  const safe = fileName.replace(/[\u0000-\u001f\u007f"\\]/g, '').trim() || 'video';
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

/**
 * Media delivery (TD-10): after checking ownership and the `ready` status the
 * API only hands out a short-lived presigned GET; the storage serves the bytes
 * and answers Range requests with 206. Media URLs are the one deliberate
 * exception to the strict-BFF rule (API data stays behind the BFF).
 */
@Injectable()
export class VideoDeliveryService {
  constructor(
    private readonly videosService: VideosService,
    private readonly storage: StorageService,
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
  ) {}

  async getStreamUrl(publicId: string, userId: string): Promise<string> {
    const video = await this.findReady(publicId, userId);
    return this.presign(video.source_key);
  }

  async getDownloadUrl(publicId: string, userId: string): Promise<string> {
    const video = await this.findReady(publicId, userId);
    return this.presign(
      video.source_key,
      buildAttachmentDisposition(video.original_file_name),
    );
  }

  async getThumbnailUrl(publicId: string, userId: string): Promise<string> {
    const video = await this.findReady(publicId, userId);
    if (!video.thumbnail_key) throw new VideoNotReadyException();
    return this.presign(video.thumbnail_key);
  }

  private async findReady(publicId: string, userId: string): Promise<Video> {
    const video = await this.videosService.findOwnedOrFail(publicId, userId);
    if (video.status !== VideoStatus.READY) throw new VideoNotReadyException();
    return video;
  }

  private presign(key: string, contentDisposition?: string): Promise<string> {
    return this.storage.presignGetObject(key, {
      expiresIn: this.config.deliveryUrlTtlSeconds,
      signer: 'public',
      contentDisposition,
    });
  }
}
