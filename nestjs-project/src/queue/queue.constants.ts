import type { JobsOptions } from 'bullmq';

export const QUEUES = {
  VIDEO_PROCESSING: 'video-processing',
  VIDEO_CLEANUP: 'video-cleanup',
} as const;

export const JOBS = {
  PROCESS_VIDEO: 'process-video',
  CLEANUP_STALE_DRAFTS: 'cleanup-stale-drafts',
} as const;

export const JOB_SCHEDULERS = {
  STALE_DRAFT_CLEANUP: 'stale-draft-cleanup',
} as const;

const ONE_DAY_SECONDS = 24 * 60 * 60;

/** Retry and retention policy shared by every job (phase-03-videos/TD-09). */
export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: { age: ONE_DAY_SECONDS },
  removeOnFail: { age: 7 * ONE_DAY_SECONDS },
} as const satisfies JobsOptions;

export interface ProcessVideoJobData {
  videoId: string;
}
