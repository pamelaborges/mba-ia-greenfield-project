import type { JobsOptions } from 'bullmq';

export const VIDEO_PROCESSING_QUEUE = 'video-processing';
export const VIDEO_MAINTENANCE_QUEUE = 'video-maintenance';

export const QUEUE_JOBS = {
  PROCESS_VIDEO: 'process-video',
  SWEEP_STALE_DRAFTS: 'sweep-stale-drafts',
} as const;

export const STALE_DRAFT_SCHEDULER_ID = 'stale-draft-sweeper';

// TD-01 / TD-11: bounded retries with exponential backoff; the user keeps
// seeing `processing` while retries happen.
export const VIDEO_PROCESSING_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: 1000,
  removeOnFail: 5000,
} as const satisfies JobsOptions;

export interface ProcessVideoJobData {
  videoId: string;
}
