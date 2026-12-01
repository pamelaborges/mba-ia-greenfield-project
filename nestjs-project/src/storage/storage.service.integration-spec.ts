import { randomBytes, randomUUID } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { StorageModule } from './storage.module';
import { isNoSuchUploadError, StorageService } from './storage.service';

const MIB = 1024 * 1024;

const putPart = async (url: string, body: Buffer): Promise<Response> =>
  fetch(url, { method: 'PUT', body: new Uint8Array(body) });

describe('StorageService (integration)', () => {
  let module: TestingModule;
  let storage: StorageService;
  const createdKeys: string[] = [];

  const newKey = (): string => {
    const key = `test/storage/${randomUUID()}/original.mp4`;
    createdKeys.push(key);
    return key;
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    }).compile();
    await module.init(); // runs onModuleInit → ensureBucket
    storage = module.get(StorageService);
  });

  afterAll(async () => {
    await Promise.all(createdKeys.map((key) => storage.deleteObject(key)));
    await module.close();
  });

  it('ensureBucket is idempotent', async () => {
    await expect(storage.ensureBucket()).resolves.toBeUndefined();
    await expect(storage.ensureBucket()).resolves.toBeUndefined();
  });

  it('completes a multipart upload sent through presigned part URLs', async () => {
    const key = newKey();
    const part1 = randomBytes(5 * MIB);
    const part2 = randomBytes(1024);
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

    const url1 = await storage.presignUploadPart(key, uploadId, 1, 300);
    const url2 = await storage.presignUploadPart(key, uploadId, 2, 300);
    const res1 = await putPart(url1, part1);
    const res2 = await putPart(url2, part2);
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(res1.headers.get('etag')).toBeTruthy();

    const parts = await storage.listUploadedParts(key, uploadId);
    expect(parts.map((p) => p.partNumber)).toEqual([1, 2]);

    await storage.completeMultipartUpload(key, uploadId, parts);

    const head = await storage.headObject(key);
    expect(head).toEqual({
      contentLength: part1.length + part2.length,
      contentType: 'video/mp4',
    });
  });

  it('serves Range requests with 206 on a presigned GET', async () => {
    const key = newKey();
    await storage.putObject(key, randomBytes(4096), 'video/mp4');

    const url = await storage.presignGetObject(key, {
      expiresIn: 60,
      signer: 'public',
    });
    const res = await fetch(url, { headers: { Range: 'bytes=0-99' } });

    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 0-99/4096');
    expect((await res.arrayBuffer()).byteLength).toBe(100);
  });

  it('reflects contentDisposition on the presigned GET response', async () => {
    const key = newKey();
    await storage.putObject(key, randomBytes(16), 'video/mp4');

    const url = await storage.presignGetObject(key, {
      expiresIn: 60,
      signer: 'internal',
      contentDisposition: 'attachment; filename="aula.mp4"',
    });
    const res = await fetch(url);

    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="aula.mp4"',
    );
  });

  it('headObject returns null for a missing key', async () => {
    await expect(
      storage.headObject(`test/storage/${randomUUID()}/missing`),
    ).resolves.toBeNull();
  });

  it('abortMultipartUpload discards the parts (ListParts → NoSuchUpload)', async () => {
    const key = newKey();
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    const url = await storage.presignUploadPart(key, uploadId, 1, 300);
    await putPart(url, randomBytes(1024));

    await storage.abortMultipartUpload(key, uploadId);

    const error = await storage
      .listUploadedParts(key, uploadId)
      .catch((e: unknown) => e);
    expect(isNoSuchUploadError(error)).toBe(true);
  });
});
