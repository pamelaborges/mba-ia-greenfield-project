import { randomUUID } from 'crypto';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { VideoStatus, buildSourceKey } from '../videos.constants';
import { Video } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const TEN_GIB = 10 * 1024 * 1024 * 1024;

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: `video_owner_${randomUUID()}@example.com`,
      password: 'hashed',
    });
    channel = await dataSource.getRepository(Channel).save({
      name: 'Owner',
      nickname: `owner_${randomUUID().slice(0, 8)}`,
      user_id: user.id,
    });
  });

  const buildVideo = (overrides: Partial<Video> = {}): Partial<Video> => {
    const id = randomUUID();
    return {
      id,
      public_id: randomUUID().slice(0, 11),
      channel_id: channel.id,
      title: 'Aula',
      original_file_name: 'aula.mp4',
      content_type: 'video/mp4',
      file_size: 1024,
      source_key: buildSourceKey(id, 'mp4'),
      upload_id: 'upload-1',
      part_size: 5242880,
      part_count: 1,
      ...overrides,
    };
  };

  it('defaults status to draft and leaves processing fields null', async () => {
    const saved = await videoRepository.save(buildVideo());

    const found = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(found.status).toBe(VideoStatus.DRAFT);
    expect(found.duration_seconds).toBeNull();
    expect(found.thumbnail_key).toBeNull();
    expect(found.failure_reason).toBeNull();
    expect(found.created_at).toBeInstanceOf(Date);
  });

  it('enforces unique public_id', async () => {
    await videoRepository.save(buildVideo({ public_id: 'dup-public' }));

    await expect(
      videoRepository.save(buildVideo({ public_id: 'dup-public' })),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('enforces unique source_key', async () => {
    const first = await videoRepository.save(buildVideo());

    await expect(
      videoRepository.save(buildVideo({ source_key: first.source_key })),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('rejects a channel_id that does not exist (FK)', async () => {
    await expect(
      videoRepository.save(buildVideo({ channel_id: randomUUID() })),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('round-trips a 10 GiB file_size and a numeric duration as numbers', async () => {
    const saved = await videoRepository.save(
      buildVideo({ file_size: TEN_GIB, duration_seconds: 3.04 }),
    );

    const found = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(found.file_size).toBe(TEN_GIB);
    expect(found.duration_seconds).toBe(3.04);
  });

  it('stores metadata as jsonb', async () => {
    const metadata = {
      width: 320,
      height: 240,
      videoCodec: 'h264',
      audioCodec: 'aac',
      bitRate: 123456,
      formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
      frameRate: 25,
    };
    const saved = await videoRepository.save(buildVideo({ metadata }));

    const found = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(found.metadata).toEqual(metadata);
  });

  it('loads the owning channel through the relation', async () => {
    const saved = await videoRepository.save(buildVideo());

    const found = await videoRepository.findOneOrFail({
      where: { id: saved.id },
      relations: { channel: true },
    });
    expect(found.channel.id).toBe(channel.id);
  });
});
