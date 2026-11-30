export enum VideoStatus {
  DRAFT = 'draft',
  UPLOADED = 'uploaded',
  PROCESSING = 'processing',
  READY = 'ready',
  FAILED = 'failed',
}

// Allowlist of accepted MIME types → object key extension (TD-13).
export const VIDEO_CONTENT_TYPE_EXTENSIONS: Readonly<Record<string, string>> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
};

// Codes persisted in videos.failure_reason (TD-11).
export const VIDEO_FAILURE_REASONS = {
  UPLOAD_SIZE_MISMATCH: 'UPLOAD_SIZE_MISMATCH',
  UPLOAD_ABANDONED: 'UPLOAD_ABANDONED',
  INVALID_VIDEO_FILE: 'INVALID_VIDEO_FILE',
  PROCESSING_FAILED: 'PROCESSING_FAILED',
} as const;

export type VideoFailureReason =
  (typeof VIDEO_FAILURE_REASONS)[keyof typeof VIDEO_FAILURE_REASONS];

export const VIDEO_THUMBNAIL_CONTENT_TYPE = 'image/jpeg';

// Object keys: single bucket, one prefix per video (TD-03).
export const buildSourceKey = (videoId: string, extension: string): string =>
  `videos/${videoId}/original.${extension}`;

export const buildThumbnailKey = (videoId: string): string =>
  `videos/${videoId}/thumbnail.jpg`;
