import { randomUUID } from 'crypto';
import { readFile, rm } from 'fs/promises';
import { dirname } from 'path';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { Channel } from '../src/channels/entities/channel.entity';
import {
  VIDEO_MAINTENANCE_QUEUE,
  VIDEO_PROCESSING_QUEUE,
} from '../src/queue/queue.constants';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { generateSampleVideo } from '../src/test/video-fixtures';
import { VideoProcessingModule } from '../src/video-processing/video-processing.module';
import { Video } from '../src/videos/entities/video.entity';
import { VideoStatus, buildSourceKey } from '../src/videos/videos.constants';
import {
  E2eContext,
  TestUser,
  createConfirmedUser,
  createE2eApp,
  putParts,
} from './support/videos-e2e';

const READY_TIMEOUT_MS = 30000;

describe('videos-delivery', () => {
  let ctx: E2eContext;
  let owner: TestUser;
  let other: TestUser;
  let sample: Buffer;
  let samplePath: string;

  beforeAll(async () => {
    // API + in-process worker consuming the test-prefixed queues.
    ctx = await createE2eApp([AppModule, VideoProcessingModule]);
    samplePath = await generateSampleVideo({ durationSeconds: 3 });
    sample = await readFile(samplePath);
  }, 60000);

  afterAll(async () => {
    for (const name of [VIDEO_PROCESSING_QUEUE, VIDEO_MAINTENANCE_QUEUE]) {
      await ctx.moduleFixture
        .get<Queue>(getQueueToken(name))
        .obliterate({ force: true });
    }
    await ctx.app.close();
    await rm(dirname(samplePath), { recursive: true, force: true });
  });

  beforeEach(async () => {
    await cleanAllTables(ctx.dataSource);
    owner = await createConfirmedUser(ctx);
    other = await createConfirmedUser(ctx);
  });

  const api = () => request(ctx.app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  // Full flow of the phase: draft → parts PUT to MinIO → complete → worker
  // (FFmpeg) → ready. Polls the public status endpoint.
  const uploadAndWaitReady = async (): Promise<string> => {
    const created = await api()
      .post('/videos')
      .set(auth(owner.accessToken))
      .send({
        fileName: 'aula.mp4',
        fileSize: sample.length,
        contentType: 'video/mp4',
      })
      .expect(201);
    const { publicId, parts, partSize } = created.body;
    expect(await putParts(parts, sample, partSize)).toEqual(
      parts.map(() => 200),
    );
    await api()
      .post(`/videos/${publicId}/complete`)
      .set(auth(owner.accessToken))
      .expect(200);

    const deadline = Date.now() + READY_TIMEOUT_MS;
    for (;;) {
      const res = await api()
        .get(`/videos/${publicId}`)
        .set(auth(owner.accessToken))
        .expect(200);
      if (res.body.status === 'ready') return publicId;
      if (res.body.status === 'failed' || Date.now() > deadline) {
        throw new Error(
          `video ended as ${res.body.status} (${res.body.failureReason})`,
        );
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  };

  const insertVideo = async (status: VideoStatus): Promise<string> => {
    const channel = await ctx.dataSource
      .getRepository(Channel)
      .findOneByOrFail({ user_id: owner.userId });
    const id = randomUUID();
    const publicId = randomUUID().slice(0, 11);
    await ctx.dataSource.getRepository(Video).insert({
      id,
      public_id: publicId,
      channel_id: channel.id,
      title: 'Aula',
      status,
      original_file_name: 'aula.mp4',
      content_type: 'video/mp4',
      file_size: 1024,
      source_key: buildSourceKey(id, 'mp4'),
      upload_id: null,
      part_size: 5242880,
      part_count: 1,
    });
    return publicId;
  };

  // 1. Fluxo completo até a entrega

  it('stream-redirects-and-serves-range', async () => {
    const publicId = await uploadAndWaitReady();

    const res = await api()
      .get(`/videos/${publicId}/stream`)
      .set(auth(owner.accessToken))
      .expect(302);
    const media = await fetch(res.headers.location, {
      headers: { Range: 'bytes=0-1023' },
    });

    expect(media.status).toBe(206);
    expect(media.headers.get('content-range')).toMatch(/^bytes 0-1023\//);
    expect((await media.arrayBuffer()).byteLength).toBe(1024);
  }, 60000);

  it('download-redirects-with-attachment', async () => {
    const publicId = await uploadAndWaitReady();

    const res = await api()
      .get(`/videos/${publicId}/download`)
      .set(auth(owner.accessToken))
      .expect(302);
    const media = await fetch(res.headers.location);

    expect(media.status).toBe(200);
    expect(media.headers.get('content-disposition')).toContain('attachment');
    expect(media.headers.get('content-disposition')).toContain('aula.mp4');
  }, 60000);

  it('thumbnail-redirects-to-jpeg', async () => {
    const publicId = await uploadAndWaitReady();

    const res = await api()
      .get(`/videos/${publicId}/thumbnail`)
      .set(auth(owner.accessToken))
      .expect(302);
    const image = await fetch(res.headers.location);
    const bytes = Buffer.from(await image.arrayBuffer());

    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/jpeg');
    expect(bytes.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  }, 60000);

  // 2. Guardas de estado e de dono

  it('not-ready-gets-409', async () => {
    const publicId = await insertVideo(VideoStatus.PROCESSING);

    const res = await api()
      .get(`/videos/${publicId}/stream`)
      .set(auth(owner.accessToken))
      .expect(409);

    expect(res.body.error).toBe('VIDEO_NOT_READY');
  });

  it('other-user-gets-404', async () => {
    const publicId = await insertVideo(VideoStatus.READY);

    const res = await api()
      .get(`/videos/${publicId}/download`)
      .set(auth(other.accessToken))
      .expect(404);

    expect(res.body.error).toBe('VIDEO_NOT_FOUND');
  });
});
