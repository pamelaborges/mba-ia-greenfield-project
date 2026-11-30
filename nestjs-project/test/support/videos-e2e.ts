import { randomBytes, randomUUID } from 'crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { AuthService } from '../../src/auth/auth.service';
import { DomainExceptionFilter } from '../../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../../src/common/filters/validation-exception.filter';
import { User } from '../../src/users/entities/user.entity';

export const MIB = 1024 * 1024;

export interface E2eContext {
  app: INestApplication<App>;
  moduleFixture: TestingModule;
  dataSource: DataSource;
}

// Reproduces main.ts global config (pipes + filters), per nestjs-testing rule.
export async function createE2eApp(
  imports: unknown[] = [AppModule],
): Promise<E2eContext> {
  const moduleFixture = await Test.createTestingModule({
    imports: imports as never[],
  }).compile();

  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  await app.init();

  return { app, moduleFixture, dataSource: moduleFixture.get(DataSource) };
}

export interface TestUser {
  userId: string;
  accessToken: string;
}

// Registers through the real AuthService (user + channel), marks the e-mail as
// confirmed and logs in over HTTP to obtain a genuine access token.
export async function createConfirmedUser(ctx: E2eContext): Promise<TestUser> {
  const email = `video_${randomUUID()}@example.com`;
  const password = 'password123';

  const { id } = await ctx.app.get(AuthService).register({ email, password });
  await ctx.dataSource
    .getRepository(User)
    .update({ id }, { is_confirmed: true });

  ctx.app.get<ThrottlerStorageService>(ThrottlerStorage).storage.clear();
  const res = await request(ctx.app.getHttpServer())
    .post('/auth/login')
    .send({ email, password })
    .expect(200);

  const { access_token } = res.body as { access_token: string };
  return { userId: id, accessToken: access_token };
}

export interface UploadPart {
  partNumber: number;
  url: string;
}

// PUTs the slices of `data` that belong to the given parts straight to the
// object storage, as a browser client would.
export async function putParts(
  parts: UploadPart[],
  data: Buffer,
  partSize: number,
): Promise<number[]> {
  const responses = await Promise.all(
    parts.map((part) => {
      const start = (part.partNumber - 1) * partSize;
      const body = data.subarray(
        start,
        Math.min(start + partSize, data.length),
      );
      return fetch(part.url, { method: 'PUT', body: new Uint8Array(body) });
    }),
  );
  return responses.map((r) => r.status);
}

export const randomPayload = (size: number): Buffer => randomBytes(size);
