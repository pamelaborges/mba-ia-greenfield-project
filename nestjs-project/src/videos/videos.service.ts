import { randomUUID } from 'crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import videosConfig from '../config/videos.config';
import { StorageService } from '../storage/storage.service';
import type { InitiateUploadDto } from './dto/initiate-upload.dto';
import { Video } from './entities/video.entity';
import {
  FileTooLargeException,
  UnsupportedVideoTypeException,
  VideoNotFoundException,
  VideoNotInDraftException,
} from './exceptions/video.exceptions';
import { generatePublicId } from './public-id.util';
import {
  VIDEO_CONTENT_TYPE_EXTENSIONS,
  VideoStatus,
  buildSourceKey,
} from './videos.constants';

const PG_UNIQUE_VIOLATION = '23505';
const MAX_PUBLIC_ID_ATTEMPTS = 5;
const MAX_MULTIPART_PARTS = 10000;
const TITLE_MAX_LENGTH = 100;

export interface UploadPartUrl {
  partNumber: number;
  url: string;
}

export interface UploadSession {
  video: Video;
  parts: UploadPartUrl[];
  urlsExpireAt: Date;
}

export interface UploadProgress extends UploadSession {
  uploadedParts: number[];
}

function isUniqueViolationOn(err: unknown, column: string): boolean {
  if (!(err instanceof QueryFailedError)) return false;
  const e = err as QueryFailedError & { code?: string; detail?: string };
  return (
    e.code === PG_UNIQUE_VIOLATION &&
    typeof e.detail === 'string' &&
    e.detail.includes(column)
  );
}

function defaultTitle(fileName: string): string {
  const withoutExtension = fileName.replace(/\.[^./\\]+$/, '').trim();
  return (withoutExtension || fileName).slice(0, TITLE_MAX_LENGTH);
}

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storage: StorageService,
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
  ) {}

  /**
   * Pre-registers the video as `draft`, opens the multipart upload on the
   * object storage and returns presigned part URLs (TD-04, TD-05, TD-13).
   * No video byte goes through the API.
   */
  async initiateUpload(
    userId: string,
    dto: InitiateUploadDto,
  ): Promise<UploadSession> {
    const extension = this.resolveExtension(dto.contentType);
    if (dto.fileSize > this.config.maxFileSizeBytes) {
      throw new FileTooLargeException(this.config.maxFileSizeBytes);
    }

    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) {
      // Every user gets a channel at registration (phase 02); absence is a
      // broken invariant, not a client error.
      throw new Error(`No channel found for user ${userId}`);
    }

    const partSize = this.config.uploadPartSizeBytes;
    const partCount = Math.ceil(dto.fileSize / partSize);
    if (partCount > MAX_MULTIPART_PARTS) {
      throw new Error(
        `Part size ${partSize} yields ${partCount} parts (max ${MAX_MULTIPART_PARTS})`,
      );
    }

    const id = randomUUID();
    const sourceKey = buildSourceKey(id, extension);
    const uploadId = await this.storage.createMultipartUpload(
      sourceKey,
      dto.contentType,
    );

    let video: Video;
    try {
      video = await this.insertDraft({
        id,
        channel_id: channel.id,
        title: dto.title ?? defaultTitle(dto.fileName),
        status: VideoStatus.DRAFT,
        original_file_name: dto.fileName,
        content_type: dto.contentType,
        file_size: dto.fileSize,
        source_key: sourceKey,
        upload_id: uploadId,
        part_size: partSize,
        part_count: partCount,
      });
    } catch (error) {
      // Compensation: do not leave an orphan multipart upload behind.
      await this.storage.abortMultipartUpload(sourceKey, uploadId);
      throw error;
    }

    const partNumbers = Array.from({ length: partCount }, (_, i) => i + 1);
    return this.presignParts(video, partNumbers);
  }

  /**
   * Loads a video by its public id, scoped to the caller's channel. Videos of
   * other channels are reported as not found, without revealing they exist.
   */
  async findOwnedOrFail(publicId: string, userId: string): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { public_id: publicId, channel: { user_id: userId } },
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  /**
   * Resumes an interrupted upload: asks the storage which parts already
   * arrived and presigns only the missing ones (TD-04 resumability).
   */
  async getUploadSession(
    publicId: string,
    userId: string,
  ): Promise<UploadProgress> {
    const video = await this.findOwnedOrFail(publicId, userId);
    if (video.status !== VideoStatus.DRAFT || !video.upload_id) {
      throw new VideoNotInDraftException();
    }

    const uploaded = await this.storage.listUploadedParts(
      video.source_key,
      video.upload_id,
    );
    const uploadedParts = uploaded.map((part) => part.partNumber);
    const received = new Set(uploadedParts);
    const missing = Array.from(
      { length: video.part_count },
      (_, i) => i + 1,
    ).filter((partNumber) => !received.has(partNumber));

    const session = await this.presignParts(video, missing);
    return { ...session, uploadedParts };
  }

  private resolveExtension(contentType: string): string {
    const extension = VIDEO_CONTENT_TYPE_EXTENSIONS[contentType];
    if (!extension || !this.config.allowedContentTypes.includes(contentType)) {
      throw new UnsupportedVideoTypeException(contentType);
    }
    return extension;
  }

  // TD-09: the DB is the final arbiter of public_id uniqueness; a collision
  // regenerates the id a bounded number of times.
  private async insertDraft(fields: Partial<Video>): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      const candidate = this.videoRepository.create({
        ...fields,
        public_id: generatePublicId(),
      });
      try {
        await this.videoRepository.insert(candidate);
        return this.videoRepository.findOneByOrFail({ id: candidate.id });
      } catch (error) {
        if (
          !isUniqueViolationOn(error, 'public_id') ||
          attempt >= MAX_PUBLIC_ID_ATTEMPTS
        ) {
          throw error;
        }
      }
    }
  }

  private async presignParts(
    video: Video,
    partNumbers: number[],
  ): Promise<UploadSession> {
    const ttl = this.config.uploadUrlTtlSeconds;
    const parts = await Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await this.storage.presignUploadPart(
          video.source_key,
          video.upload_id!,
          partNumber,
          ttl,
        ),
      })),
    );
    return { video, parts, urlsExpireAt: new Date(Date.now() + ttl * 1000) };
  }
}
