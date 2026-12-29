import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateLegacyBacklogJobs, getBacklogOriginalSlotAt } from '../src/instagram-backlog-recovery.js';
import { zonedDateTimeToEpoch } from '../src/instagram-scheduler.js';

const timezone = 'Asia/Jakarta';
const expired = zonedDateTimeToEpoch('2026-12-25', '09:00', timezone);
const now = zonedDateTimeToEpoch('2026-12-29', '15:00', timezone);

test('migrates a legacy rescheduled QUEUED job from its oldest slotHistory entry', () => {
  const jobs = [{
    id: 'legacy-001',
    status: 'queued',
    date: '2027-01-05',
    time: '12:00',
    timeZone: timezone,
    slotKey: '2027-01-05@12:00',
    slotAt: zonedDateTimeToEpoch('2027-01-05', '12:00', timezone),
    slotHistory: ['2026-12-25@09:00', '2026-12-26@12:00'],
    rescheduledAt: '2026-12-26T05:00:00.000Z'
  }];
  const result = migrateLegacyBacklogJobs(jobs, { now, windowMinutes: 120 });
  assert.equal(result.migrated, 1);
  assert.equal(jobs[0].backlogOriginalSlotKey, '2026-12-25@09:00');
  assert.equal(jobs[0].backlogOriginalSlotAt, expired);
  assert.equal(jobs[0].backlogRecoveryStatus, 'pending');
  assert.equal(jobs[0].slotKey, '2027-01-05@12:00');
  assert.equal(getBacklogOriginalSlotAt(jobs[0]), expired);
});

test('migration is idempotent and preserves manual schedules and non-queued states', () => {
  const jobs = [
    { id: 'backlog-01', status: 'queued', timeZone: timezone, slotAt: expired, slotKey: '2026-12-25@09:00' },
    { id: 'manual-001', status: 'queued', manualSchedule: true, timeZone: timezone, slotAt: expired, slotKey: '2026-12-25@09:00' },
    { id: 'review-001', status: 'needs_review', timeZone: timezone, slotAt: expired, slotKey: '2026-12-25@09:00' },
    { id: 'done-0001', status: 'published', timeZone: timezone, slotAt: expired, slotKey: '2026-12-25@09:00' }
  ];
  const first = migrateLegacyBacklogJobs(jobs, { now });
  const second = migrateLegacyBacklogJobs(jobs, { now });
  assert.equal(first.migrated, 1);
  assert.equal(second.migrated, 0);
  assert.equal(jobs[1].backlogRecoveryStatus, undefined);
  assert.equal(jobs[2].backlogRecoveryStatus, undefined);
});

test('does not mark a slot backlog before its original window expires', () => {
  const jobs = [{ id: 'fresh001', status: 'queued', timeZone: timezone, slotAt: expired, slotKey: '2026-12-25@09:00' }];
  const result = migrateLegacyBacklogJobs(jobs, { now: expired + 119 * 60_000, windowMinutes: 120 });
  assert.equal(result.migrated, 0);
  assert.equal(jobs[0].backlogRecoveryStatus, undefined);
});

test('backlog original slot uses the earliest valid historical slot, not the new future slot', () => {
  const job = {
    slotAt: zonedDateTimeToEpoch('2027-01-05', '09:00', timezone),
    timeZone: timezone,
    slotHistory: ['2026-12-28@18:00', '2026-12-26@09:00']
  };
  assert.equal(getBacklogOriginalSlotAt(job), zonedDateTimeToEpoch('2026-12-26', '09:00', timezone));
});
