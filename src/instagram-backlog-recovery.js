import { zonedDateTimeToEpoch } from './instagram-scheduler.js';

const SLOT_KEY_PATTERN = /^(\d{4}-\d{2}-\d{2})@((?:[01]\d|2[0-3]):[0-5]\d)$/;

function getSlotTimestamp(slotKey, timeZone) {
  if (typeof slotKey !== 'string') return null;
  const match = SLOT_KEY_PATTERN.exec(slotKey);
  if (!match) return null;
  try {
    return zonedDateTimeToEpoch(match[1], match[2], timeZone);
  } catch {
    return null;
  }
}

export function getBacklogOriginalSlotAt(job) {
  if (Number.isSafeInteger(job?.backlogOriginalSlotAt)) return job.backlogOriginalSlotAt;
  const timeZone = job?.timeZone || 'Asia/Jakarta';
  const historical = (Array.isArray(job?.slotHistory) ? job.slotHistory : [])
    .map(slotKey => ({ slotKey, slotAt: getSlotTimestamp(slotKey, timeZone) }))
    .filter(item => Number.isSafeInteger(item.slotAt))
    .sort((a, b) => a.slotAt - b.slotAt);
  if (historical.length) return historical[0].slotAt;
  if (Number.isSafeInteger(job?.slotAt)) return job.slotAt;
  return null;
}

/**
 * Upgrade legacy rescheduled queue jobs without deleting or moving any entry.
 * The earliest original slot is retained as immutable backlog metadata.
 */
export function migrateLegacyBacklogJobs(jobs = [], {
  now = Date.now(),
  windowMinutes = 120
} = {}) {
  if (!Array.isArray(jobs)) throw new TypeError('jobs must be an array.');
  if (!Number.isFinite(now) || now < 0) throw new TypeError('now must be a non-negative finite timestamp.');
  if (!Number.isInteger(windowMinutes) || windowMinutes < 1 || windowMinutes > 240) {
    throw new RangeError('windowMinutes must be an integer between 1 and 240.');
  }
  const windowMs = windowMinutes * 60_000;
  let migrated = 0;
  for (const job of jobs) {
    if (!job || job.status !== 'queued' || job.manualSchedule === true) continue;
    if (job.backlogRecoveryStatus === 'published') continue;
    const originalSlotAt = getBacklogOriginalSlotAt(job);
    if (!Number.isSafeInteger(originalSlotAt) || now < originalSlotAt + windowMs) continue;
    const originalSlotKey = (Array.isArray(job.slotHistory) ? job.slotHistory : [])
      .map(slotKey => ({ slotKey, slotAt: getSlotTimestamp(slotKey, job.timeZone || 'Asia/Jakarta') }))
      .filter(item => Number.isSafeInteger(item.slotAt))
      .sort((a, b) => a.slotAt - b.slotAt)[0]?.slotKey
      || job.slotKey;
    const alreadyMigrated = job.backlogRecoveryStatus === 'pending'
      && job.backlogOriginalSlotAt === originalSlotAt
      && job.backlogOriginalSlotKey === originalSlotKey;
    if (alreadyMigrated) continue;
    job.backlogOriginalSlotAt = originalSlotAt;
    job.backlogOriginalSlotKey = originalSlotKey;
    job.backlogRecoveryStatus = 'pending';
    job.backlogDetectedAt = new Date(now).toISOString();
    migrated += 1;
  }
  return { jobs, migrated };
}
