import { randomUUID } from 'crypto';
import request from 'supertest';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { Video } from '../src/videos/entities/video.entity';
import { VideoStatus, buildSourceKey } from '../src/videos/videos.constants';
import { Channel } from '../src/channels/entities/channel.entity';
import {
  E2eContext,
  TestUser,
  createConfirmedUser,
  createE2eApp,
} from './support/videos-e2e';

describe('videos-get', () => {
  let ctx: E2eContext;
  let owner: TestUser;
  let other: TestUser;

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(ctx.dataSource);
    owner = await createConfirmedUser(ctx);
    other = await createConfirmedUser(ctx);
  });

  const insertVideo = async (overrides: Partial<Video>): Promise<Video> => {
    const channel = await ctx.dataSource
      .getRepository(Channel)
      .findOneByOrFail({ user_id: owner.userId });
    const id = randomUUID();
    const repo = ctx.dataSource.getRepository(Video);
    await repo.insert({
      id,
      public_id: randomUUID().slice(0, 11),
      channel_id: channel.id,
      title: 'Aula',
      original_file_name: 'aula.mp4',
      content_type: 'video/mp4',
      file_size: 2048,
      source_key: buildSourceKey(id, 'mp4'),
      upload_id: null,
      part_size: 5242880,
      part_count: 1,
      ...overrides,
    });
    return repo.findOneByOrFail({ id });
  };

  const get = (publicId: string, token: string) =>
    request(ctx.app.getHttpServer())
      .get(`/videos/${publicId}`)
      .set('Authorization', `Bearer ${token}`);

  // 1. Consulta pelo dono

  it('returns-ready-video', async () => {
    const video = await insertVideo({
      status: VideoStatus.READY,
      duration_seconds: 3.0,
      metadata: {
        width: 320,
        height: 240,
        videoCodec: 'h264',
        audioCodec: 'aac',
        bitRate: 1000,
        formatName: 'mp4',
        frameRate: 25,
      },
      thumbnail_key: 'videos/x/thumbnail.jpg',
    });

    const res = await get(video.public_id, owner.accessToken).expect(200);

    expect(res.body).toMatchObject({
      status: 'ready',
      durationSeconds: 3,
      metadata: { width: 320, height: 240 },
      hasThumbnail: true,
    });
    expect(res.body).not.toHaveProperty('id');
    expect(res.body).not.toHaveProperty('sourceKey');
    expect(res.body).not.toHaveProperty('uploadId');
  });

  it('returns-failure-reason', async () => {
    const video = await insertVideo({
      status: VideoStatus.FAILED,
      failure_reason: 'INVALID_VIDEO_FILE',
    });

    const res = await get(video.public_id, owner.accessToken).expect(200);

    expect(res.body.status).toBe('failed');
    expect(res.body.failureReason).toBe('INVALID_VIDEO_FILE');
  });

  // 2. Isolamento entre canais

  it('other-user-gets-404', async () => {
    const video = await insertVideo({ status: VideoStatus.READY });

    const foreign = await get(video.public_id, other.accessToken).expect(404);
    const missing = await get('naoexiste123', owner.accessToken).expect(404);

    expect(foreign.body.error).toBe('VIDEO_NOT_FOUND');
    expect(missing.body.error).toBe('VIDEO_NOT_FOUND');
  });
});
