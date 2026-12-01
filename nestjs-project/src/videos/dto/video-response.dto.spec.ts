import type { Video } from '../entities/video.entity';
import { VideoStatus } from '../videos.constants';
import { VideoResponseDto } from './video-response.dto';

const baseVideo = (overrides: Partial<Video> = {}): Video =>
  ({
    id: '6b2f6c1e-0000-4000-8000-000000000001',
    public_id: 'Ab3_dE5-gH7',
    channel_id: 'channel-1',
    title: 'Aula',
    status: VideoStatus.READY,
    original_file_name: 'aula.mp4',
    content_type: 'video/mp4',
    file_size: 1048576,
    source_key: 'videos/x/original.mp4',
    upload_id: null,
    part_size: 5242880,
    part_count: 1,
    thumbnail_key: 'videos/x/thumbnail.jpg',
    duration_seconds: 3,
    metadata: {
      width: 320,
      height: 240,
      videoCodec: 'h264',
      audioCodec: 'aac',
      bitRate: 100,
      formatName: 'mp4',
      frameRate: 25,
    },
    failure_reason: null,
    created_at: new Date('2026-11-30T10:00:00Z'),
    updated_at: new Date('2026-11-30T10:05:00Z'),
    ...overrides,
  }) as Video;

describe('VideoResponseDto.fromEntity', () => {
  it('should map a ready video to the public contract', () => {
    const dto = VideoResponseDto.fromEntity(baseVideo());

    expect(dto).toEqual({
      publicId: 'Ab3_dE5-gH7',
      title: 'Aula',
      status: 'ready',
      originalFileName: 'aula.mp4',
      contentType: 'video/mp4',
      fileSize: 1048576,
      durationSeconds: 3,
      metadata: expect.objectContaining({ width: 320, height: 240 }),
      hasThumbnail: true,
      failureReason: null,
      createdAt: '2026-11-30T10:00:00.000Z',
      updatedAt: '2026-11-30T10:05:00.000Z',
    });
  });

  it('should report hasThumbnail false and the failure reason of a failed video', () => {
    const dto = VideoResponseDto.fromEntity(
      baseVideo({
        status: VideoStatus.FAILED,
        thumbnail_key: null,
        failure_reason: 'INVALID_VIDEO_FILE',
      }),
    );

    expect(dto.hasThumbnail).toBe(false);
    expect(dto.failureReason).toBe('INVALID_VIDEO_FILE');
  });

  it('should never expose internal identifiers or storage keys', () => {
    const dto = VideoResponseDto.fromEntity(baseVideo({ upload_id: 'u-1' }));

    expect(Object.keys(dto)).not.toEqual(
      expect.arrayContaining(['id', 'sourceKey', 'uploadId', 'channelId']),
    );
    expect(JSON.stringify(dto)).not.toContain('videos/x/');
    expect(JSON.stringify(dto)).not.toContain('u-1');
  });
});
