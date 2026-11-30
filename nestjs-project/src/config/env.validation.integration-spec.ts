import { envValidationSchema } from './env.validation';
import videosConfig from './videos.config';

const requiredEnv = {
  DB_USERNAME: 'user',
  DB_PASSWORD: 'pass',
  DB_NAME: 'db',
  JWT_SECRET: 'secret',
  JWT_REFRESH_SECRET: 'refresh-secret',
  S3_ENDPOINT: 'http://minio:9000',
  S3_ACCESS_KEY: 'access',
  S3_SECRET_KEY: 'secret',
};

const validate = (env: Record<string, string>) =>
  envValidationSchema.validate(
    { ...requiredEnv, ...env },
    { allowUnknown: true, abortEarly: false },
  );

describe('envValidationSchema — SWAGGER_ENABLED', () => {
  it('should reject SWAGGER_ENABLED with an invalid value', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'invalid' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('SWAGGER_ENABLED');
  });

  it('should accept SWAGGER_ENABLED=true', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'true' });
    expect(error).toBeUndefined();
  });

  it('should accept SWAGGER_ENABLED=false', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'false' });
    expect(error).toBeUndefined();
  });

  it('should apply default false when SWAGGER_ENABLED is not set', () => {
    const { value, error } = validate({});
    expect(error).toBeUndefined();
    expect(value.SWAGGER_ENABLED).toBe('false');
  });
});

describe('envValidationSchema — object storage', () => {
  it('should reject a missing S3_ENDPOINT', () => {
    const { error } = envValidationSchema.validate(
      { ...requiredEnv, S3_ENDPOINT: undefined },
      { allowUnknown: true, abortEarly: false },
    );
    expect(error).toBeDefined();
    expect(error!.message).toContain('S3_ENDPOINT');
  });

  it('should reject missing S3 credentials', () => {
    const { error } = envValidationSchema.validate(
      { ...requiredEnv, S3_ACCESS_KEY: undefined, S3_SECRET_KEY: undefined },
      { allowUnknown: true, abortEarly: false },
    );
    expect(error!.message).toContain('S3_ACCESS_KEY');
    expect(error!.message).toContain('S3_SECRET_KEY');
  });
});

describe('envValidationSchema — queue and videos defaults', () => {
  it('should default REDIS_HOST to the Compose service name and QUEUE_PREFIX', () => {
    const { value, error } = validate({});
    expect(error).toBeUndefined();
    expect(value.REDIS_HOST).toBe('redis');
    expect(value.REDIS_PORT).toBe(6379);
    expect(value.QUEUE_PREFIX).toBe('streamtube');
  });

  it('should default the 10 GiB limit and the 64 MiB part size', () => {
    const { value } = validate({});
    expect(value.VIDEO_MAX_FILE_SIZE_BYTES).toBe(10737418240);
    expect(value.VIDEO_UPLOAD_PART_SIZE_BYTES).toBe(67108864);
  });

  it('should reject a part size below the S3 minimum of 5 MiB', () => {
    const { error } = validate({ VIDEO_UPLOAD_PART_SIZE_BYTES: '1048576' });
    expect(error!.message).toContain('VIDEO_UPLOAD_PART_SIZE_BYTES');
  });
});

describe('videosConfig namespace', () => {
  const VIDEO_ENV_KEYS = [
    'VIDEO_MAX_FILE_SIZE_BYTES',
    'VIDEO_UPLOAD_PART_SIZE_BYTES',
    'VIDEO_ALLOWED_CONTENT_TYPES',
    'VIDEO_DRAFT_TTL_HOURS',
  ];
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = Object.fromEntries(VIDEO_ENV_KEYS.map((k) => [k, process.env[k]]));
    VIDEO_ENV_KEYS.forEach((k) => delete process.env[k]);
  });

  afterEach(() => {
    Object.entries(saved).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
  });

  it('should resolve the documented defaults when no VIDEO_* variable is set', () => {
    const config = videosConfig();
    expect(config.maxFileSizeBytes).toBe(10737418240);
    expect(config.uploadPartSizeBytes).toBe(67108864);
    expect(config.draftTtlHours).toBe(24);
    expect(config.allowedContentTypes).toEqual([
      'video/mp4',
      'video/quicktime',
      'video/webm',
      'video/x-matroska',
    ]);
  });

  it('should parse a custom allowlist', () => {
    process.env.VIDEO_ALLOWED_CONTENT_TYPES = 'video/mp4, video/webm';
    expect(videosConfig().allowedContentTypes).toEqual([
      'video/mp4',
      'video/webm',
    ]);
  });
});
