import { getBacklogOriginalSlotAt } from './instagram-backlog-recovery.js';

export const DEFAULT_QUEUE_DRAIN_INTERVAL_MS = 5 * 60 * 1000;

function compareQueuedJobs(a, b) {
  const aRequestedAt = Date.parse(a.manualPublishRequestedAt || '');
  const bRequestedAt = Date.parse(b.manualPublishRequestedAt || '');
  const aManual = typeof a.manualPublishRequestId === 'string' && Number.isFinite(aRequestedAt);
  const bManual = typeof b.manualPublishRequestId === 'string' && Number.isFinite(bRequestedAt);

  if (aManual !== bManual) return aManual ? -1 : 1;
  if (aManual && bManual && aRequestedAt !== bRequestedAt) return aRequestedAt - bRequestedAt;
  const aBacklogAt = getBacklogOriginalSlotAt(a);
  const bBacklogAt = getBacklogOriginalSlotAt(b);
  return Number(aBacklogAt ?? a.scheduledAt ?? 0) - Number(bBacklogAt ?? b.scheduledAt ?? 0);
}

/**
 * Return only queued jobs for an explicit backlog drain.
 * Scheduled timestamps are intentionally ignored by the publisher, but the
 * original order is preserved. Pending approval and needs-review jobs remain
 * excluded until separately reviewed/approved.
 */
export function getQueueDrainJobs(jobs = []) {
  if (!Array.isArray(jobs)) throw new TypeError('jobs must be an array.');
  return jobs
    .filter(job => job && job.status === 'queued')
    .slice()
    .sort(compareQueuedJobs);
}

/**
 * Select overdue jobs using immutable original-slot metadata, including jobs
 * rescheduled by older versions. One-off manual schedules remain excluded.
 */
export function getMissedQueueDrainJobs(jobs = [], now = Date.now(), windowMinutes = 120) {
  if (!Array.isArray(jobs)) throw new TypeError('jobs must be an array.');
  if (!Number.isFinite(now) || now < 0) throw new TypeError('now must be a non-negative finite number.');
  if (!Number.isInteger(windowMinutes) || windowMinutes < 1 || windowMinutes > 240) {
    throw new RangeError('windowMinutes must be an integer between 1 and 240.');
  }
  const windowMs = windowMinutes * 60_000;
  return jobs
    .filter(job => job
      && job.status === 'queued'
      && job.manualSchedule !== true
      && (job.backlogRecoveryStatus === 'pending'
        || (Number.isSafeInteger(getBacklogOriginalSlotAt(job))
          && now >= getBacklogOriginalSlotAt(job) + windowMs))
      && (!job.backlogNextAttemptAt || !Number.isFinite(Date.parse(job.backlogNextAttemptAt))
        || now >= Date.parse(job.backlogNextAttemptAt)))
    .slice()
    .sort(compareQueuedJobs);
}

/**
 * Calculate the remaining cooldown after a previous upload attempt finished.
 * The first attempt is immediate; subsequent attempts wait the full interval
 * from completion, not from request start.
 */
export function getQueueDrainWaitMs(lastUploadFinishedAt, now = Date.now(), intervalMs = DEFAULT_QUEUE_DRAIN_INTERVAL_MS) {
  if (!Number.isFinite(now) || now < 0) throw new TypeError('now must be a non-negative finite number.');
  if (!Number.isFinite(intervalMs) || intervalMs < 1 || intervalMs > 24 * 60 * 60 * 1000) {
    throw new RangeError('intervalMs must be between 1 ms and 24 hours.');
  }
  if (lastUploadFinishedAt === null || lastUploadFinishedAt === undefined) return 0;
  if (!Number.isFinite(lastUploadFinishedAt) || lastUploadFinishedAt < 0) {
    throw new TypeError('lastUploadFinishedAt must be null or a non-negative finite number.');
  }
  return Math.max(0, intervalMs - (now - lastUploadFinishedAt));
}
