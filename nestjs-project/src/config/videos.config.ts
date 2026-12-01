import { registerAs } from '@nestjs/config';

const DEFAULT_ALLOWED_CONTENT_TYPES =
  'video/mp4,video/quicktime,video/webm,video/x-matroska';

const toInt = (value: string | undefined, fallback: number): number =>
  value === undefined || value === '' ? fallback : parseInt(value, 10);

export default registerAs('videos', () => ({
  maxFileSizeBytes: toInt(process.env.VIDEO_MAX_FILE_SIZE_BYTES, 10737418240),
  uploadPartSizeBytes: toInt(
    process.env.VIDEO_UPLOAD_PART_SIZE_BYTES,
    67108864,
  ),
  allowedContentTypes: (
    process.env.VIDEO_ALLOWED_CONTENT_TYPES || DEFAULT_ALLOWED_CONTENT_TYPES
  )
    .split(',')
    .map((type) => type.trim())
    .filter((type) => type.length > 0),
  uploadUrlTtlSeconds: toInt(process.env.VIDEO_UPLOAD_URL_TTL_SECONDS, 21600),
  deliveryUrlTtlSeconds: toInt(process.env.VIDEO_DELIVERY_URL_TTL_SECONDS, 300),
  processingUrlTtlSeconds: toInt(
    process.env.VIDEO_PROCESSING_URL_TTL_SECONDS,
    3600,
  ),
  draftTtlHours: toInt(process.env.VIDEO_DRAFT_TTL_HOURS, 24),
  draftSweepIntervalMs: toInt(
    process.env.VIDEO_DRAFT_SWEEP_INTERVAL_MS,
    3600000,
  ),
}));
