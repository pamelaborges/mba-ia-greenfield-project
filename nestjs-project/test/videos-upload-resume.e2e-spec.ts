import request from 'supertest';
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

describe('videos-upload-resume', () => {
  let ctx: E2eContext;
  let owner: TestUser;
  let other: TestUser;
  let publicId: string;
  let partSize: number;
  let initialParts: { partNumber: number; url: string }[];
  // 3 parts with the 5 MiB test part size (setup-test-env.ts).
  const payload = randomPayload(10 * MIB + 1024);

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

    const res = await request(ctx.app.getHttpServer())
      .post('/videos')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({
        fileName: 'aula.mp4',
        fileSize: payload.length,
        contentType: 'video/mp4',
      })
      .expect(201);
    publicId = res.body.publicId;
    partSize = res.body.partSize;
    initialParts = res.body.parts;
    expect(res.body.partCount).toBe(3);
  });

  const getUpload = (token: string) =>
    request(ctx.app.getHttpServer())
      .get(`/videos/${publicId}/upload`)
      .set('Authorization', `Bearer ${token}`);

  // 1. Retomada do upload

  it('lists-uploaded-and-missing-parts', async () => {
    const res1 = await fetch(initialParts[0].url, {
      method: 'PUT',
      body: new Uint8Array(payload.subarray(0, partSize)),
    });
    expect(res1.status).toBe(200);
    expect(res1.headers.get('etag')).toBeTruthy();

    const res = await getUpload(owner.accessToken).expect(200);

    expect(res.body.uploadedParts).toEqual([1]);
    expect(
      res.body.parts.map((p: { partNumber: number }) => p.partNumber),
    ).toEqual([2, 3]);
  });

  it('resumed-urls-accept-missing-parts', async () => {
    await putParts([initialParts[0]], payload, partSize);
    const resumed = await getUpload(owner.accessToken).expect(200);

    const statuses = await putParts(resumed.body.parts, payload, partSize);
    expect(statuses).toEqual([200, 200]);

    const res = await getUpload(owner.accessToken).expect(200);
    expect(res.body.uploadedParts).toEqual([1, 2, 3]);
    expect(res.body.parts).toEqual([]);
  });

  // 2. Acesso e estado

  it('other-user-gets-404', async () => {
    const res = await getUpload(other.accessToken).expect(404);

    expect(res.body.error).toBe('VIDEO_NOT_FOUND');
  });

  it('not-in-draft-gets-409', async () => {
    await ctx.dataSource
      .getRepository(Video)
      .update(
        { public_id: publicId },
        { status: VideoStatus.UPLOADED, upload_id: null },
      );

    const res = await getUpload(owner.accessToken).expect(409);

    expect(res.body.error).toBe('VIDEO_NOT_IN_DRAFT');
  });
});
