import request from 'supertest';
import { Video } from '../src/videos/entities/video.entity';
import { cleanAllTables } from '../src/test/create-test-data-source';
import {
  E2eContext,
  MIB,
  TestUser,
  createConfirmedUser,
  createE2eApp,
} from './support/videos-e2e';

describe('videos-create', () => {
  let ctx: E2eContext;
  let owner: TestUser;

  const validBody = {
    fileName: 'aula.mp4',
    fileSize: 12 * MIB,
    contentType: 'video/mp4',
  };

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(ctx.dataSource);
    owner = await createConfirmedUser(ctx);
  });

  const post = (body: object, token: string | null = owner.accessToken) => {
    const req = request(ctx.app.getHttpServer()).post('/videos');
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req.send(body);
  };

  // 1. Pré-cadastro do rascunho

  it('creates-draft-with-presigned-parts', async () => {
    const res = await post(validBody).expect(201);

    expect(res.body.status).toBe('draft');
    expect(res.body.title).toBe('aula');
    expect(res.body.publicId).toMatch(/^[A-Za-z0-9_-]{11}$/);
    expect(res.body.parts).toHaveLength(res.body.partCount);
    for (const part of res.body.parts) {
      expect(part.url).toMatch(/^http/);
    }

    const row = await ctx.dataSource.getRepository(Video).findOneOrFail({
      where: { public_id: res.body.publicId },
      relations: { channel: true },
    });
    expect(row.status).toBe('draft');
    expect(row.channel.user_id).toBe(owner.userId);
    expect(row.upload_id).toBeTruthy();
  });

  it('distinct-public-ids', async () => {
    const first = await post(validBody).expect(201);
    const second = await post(validBody).expect(201);

    expect(first.body.publicId).not.toBe(second.body.publicId);
  });

  // 2. Regras de aceitação do arquivo

  it('rejects-file-above-10gib', async () => {
    const res = await post({ ...validBody, fileSize: 10737418241 }).expect(413);

    expect(res.body.error).toBe('FILE_TOO_LARGE');
    expect(await ctx.dataSource.getRepository(Video).count()).toBe(0);
  });

  it('rejects-unsupported-content-type', async () => {
    const res = await post({
      ...validBody,
      contentType: 'application/pdf',
    }).expect(415);

    expect(res.body.error).toBe('UNSUPPORTED_VIDEO_TYPE');
  });

  it('validation-wiring', async () => {
    const withoutSize = {
      fileName: validBody.fileName,
      contentType: validBody.contentType,
    };

    await post(withoutSize).expect(400);
  });

  // 3. Autenticação

  it('requires-bearer-token', async () => {
    await post(validBody, null).expect(401);
  });
});
