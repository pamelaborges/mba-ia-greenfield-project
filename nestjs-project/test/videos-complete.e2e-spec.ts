import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { VIDEO_PROCESSING_QUEUE } from '../src/queue/queue.constants';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { Video } from '../src/videos/entities/video.entity';
import { VideoStatus } from '../src/videos/videos.constants';
import {
  E2eContext,
  MIB,
  TestUser,
  createConfirmedUser,
  createE2eApp,
  putParts,
  randomPayload,
} from './support/videos-e2e';

describe('videos-complete', () => {
  let ctx: E2eContext;
  let queue: Queue;
  let owner: TestUser;
  // 2 parts with the 5 MiB test part size (setup-test-env.ts).
  const payload = randomPayload(5 * MIB + 2048);

  beforeAll(async () => {
    ctx = await createE2eApp();
    queue = ctx.moduleFixture.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await ctx.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(ctx.dataSource);
    await queue.obliterate({ force: true });
    owner = await createConfirmedUser(ctx);
  });

  const createDraft = async (fileSize = payload.length) => {
    const res = await request(ctx.app.getHttpServer())
      .post('/videos')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ fileName: 'aula.mp4', fileSize, contentType: 'video/mp4' })
      .expect(201);
    return res.body as {
      publicId: string;
      partSize: number;
      parts: { partNumber: number; url: string }[];
    };
  };

  const complete = (publicId: string) =>
    request(ctx.app.getHttpServer())
      .post(`/videos/${publicId}/complete`)
      .set('Authorization', `Bearer ${owner.accessToken}`);

  const getVideo = (publicId: string) =>
    ctx.dataSource
      .getRepository(Video)
      .findOneByOrFail({ public_id: publicId });

  // 1. Conclusão bem-sucedida

  it('completes-and-enqueues', async () => {
    const draft = await createDraft();
    await putParts(draft.parts, payload, draft.partSize);

    const res = await complete(draft.publicId).expect(200);

    expect(res.body).toEqual({ publicId: draft.publicId, status: 'uploaded' });
    const video = await getVideo(draft.publicId);
    const job = await queue.getJob(video.id);
    expect(job?.name).toBe('process-video');
    expect(job?.data).toEqual({ videoId: video.id });
  });

  it('idempotent-when-uploaded', async () => {
    const draft = await createDraft();
    await putParts(draft.parts, payload, draft.partSize);

    await complete(draft.publicId).expect(200);
    const second = await complete(draft.publicId).expect(200);

    expect(second.body.status).toBe('uploaded');
    expect(await queue.getJobCountByTypes('waiting', 'delayed', 'active')).toBe(
      1,
    );
  });

  // 2. Falhas de conclusão

  it('incomplete-upload', async () => {
    const draft = await createDraft();
    await putParts([draft.parts[0]], payload, draft.partSize);

    const res = await complete(draft.publicId).expect(409);

    expect(res.body.error).toBe('UPLOAD_INCOMPLETE');
    expect((await getVideo(draft.publicId)).status).toBe(VideoStatus.DRAFT);
  });

  it('size-mismatch-fails-video', async () => {
    // Declares 1 MiB (single part) but sends only 512 KiB.
    const draft = await createDraft(MIB);
    const statuses = await putParts(
      draft.parts,
      randomPayload(512 * 1024),
      draft.partSize,
    );
    expect(statuses).toEqual([200]);

    const res = await complete(draft.publicId).expect(422);

    expect(res.body.error).toBe('UPLOAD_SIZE_MISMATCH');
    const video = await getVideo(draft.publicId);
    expect(video.status).toBe(VideoStatus.FAILED);
    expect(video.failure_reason).toBe('UPLOAD_SIZE_MISMATCH');
    const storage = ctx.app.get(StorageService);
    expect(await storage.headObject(video.source_key)).toBeNull();
  });

  it('not-in-draft', async () => {
    const draft = await createDraft();
    await ctx.dataSource
      .getRepository(Video)
      .update({ public_id: draft.publicId }, { status: VideoStatus.READY });

    const res = await complete(draft.publicId).expect(409);

    expect(res.body.error).toBe('VIDEO_NOT_IN_DRAFT');
  });
});
