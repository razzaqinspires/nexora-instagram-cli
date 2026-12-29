import test from 'node:test';
import assert from 'node:assert/strict';
import { getZonedParts, zonedDateTimeToEpoch, scheduleNextSlot, getDueJobs, getUpcomingJobs, rescheduleMissedJobs, inspectDailySlots, validatePublishingQueue, getQueueAttribution, getQueueAttributionLabel } from '../src/instagram-scheduler.js';

const options = { timeZone: 'Asia/Jakarta', slots: ['09:00', '12:00', '18:00'], windowMinutes: 120 };

test('converts Jakarta wall-clock slot to the expected local time', () => {
  const epoch = zonedDateTimeToEpoch('2026-12-05', '09:00', 'Asia/Jakarta');
  assert.equal(getZonedParts(epoch, 'Asia/Jakarta').date, '2026-12-05');
  assert.equal(getZonedParts(epoch, 'Asia/Jakarta').time, '09:00');
});

test('assigns the next available slot and advances to tomorrow after three daily slots', () => {
  const now = zonedDateTimeToEpoch('2026-12-04', '10:00', 'Asia/Jakarta');
  const first = scheduleNextSlot(now, [], options);
  assert.equal(first.date, '2026-12-04');
  assert.equal(first.time, '09:00');
  assert.equal(first.scheduledAt, now);
  const queue = ['09:00', '12:00', '18:00'].map(time => ({ slotKey: `2026-12-04@${time}`, status: 'queued' }));
  const next = scheduleNextSlot(now, queue, options);
  assert.equal(next.date, '2026-12-05');
  assert.equal(next.time, '09:00');
});

test('uses the active 2-hour slot window immediately when no post is assigned yet', () => {
  const slotAt = zonedDateTimeToEpoch('2026-12-04', '09:00', 'Asia/Jakarta');
  const result = scheduleNextSlot(slotAt + 90 * 60_000, [], options);
  assert.equal(result.time, '09:00');
  assert.equal(result.lateStart, true);
  assert.equal(result.scheduledAt, slotAt + 90 * 60_000);
});

test('does not reuse occupied slots, including already published entries', () => {
  const now = zonedDateTimeToEpoch('2026-12-04', '09:00', 'Asia/Jakarta');
  const result = scheduleNextSlot(now, [{ slotKey: '2026-12-04@09:00', status: 'published' }], options);
  assert.equal(result.time, '12:00');
});

test('backlog-drained published jobs release their original calendar slot', () => {
  const now = zonedDateTimeToEpoch('2026-12-04', '09:00', 'Asia/Jakarta');
  const result = scheduleNextSlot(now, [{
    id: 'drained',
    status: 'published',
    date: '2026-12-04',
    time: '09:00',
    slotKey: '2026-12-04@09:00',
    slotAt: now,
    scheduledAt: now,
    timeZone: 'Asia/Jakarta',
    backlogDrained: true
  }], options);

  assert.equal(result.slotKey, '2026-12-04@09:00');
  assert.equal(result.scheduledAt, now);
});

test('returns due jobs only, ordered by schedule time', () => {
  const result = getDueJobs([
    { id: 'b', status: 'queued', scheduledAt: 200 },
    { id: 'a', status: 'queued', scheduledAt: 100 },
    { id: 'c', status: 'published', scheduledAt: 50 },
    { id: 'd', status: 'queued', scheduledAt: 300 }
  ], 200);
  assert.deepEqual(result.map(job => job.id), ['a', 'b']);
});

test('manual publish requests make only the selected queued job due immediately', () => {
  const jobs = [
    { id: 'scheduled-later', status: 'queued', scheduledAt: 90_000 },
    { id: 'manual-now', status: 'queued', scheduledAt: 120_000, manualPublishRequestId: '12345678-abcd-4abc-8abc-123456789abc', manualPublishRequestedAt: new Date(1_000).toISOString() },
    { id: 'pending', status: 'pending_approval', scheduledAt: 500, manualPublishRequestId: '22345678-abcd-4abc-8abc-123456789abc', manualPublishRequestedAt: new Date(500).toISOString() },
    { id: 'manual-future', status: 'queued', scheduledAt: 130_000, manualPublishRequestId: '32345678-abcd-4abc-8abc-123456789abc', manualPublishRequestedAt: new Date(5_000).toISOString() }
  ];
  assert.deepEqual(getDueJobs(jobs, 2_000).map(job => job.id), ['manual-now']);
});

test('reschedules a missed queued job to the next fixed slot after downtime', () => {
  const missedAt = zonedDateTimeToEpoch('2026-12-04', '09:00', 'Asia/Jakarta');
  const now = zonedDateTimeToEpoch('2026-12-04', '13:00', 'Asia/Jakarta');
  const result = rescheduleMissedJobs([{ id: 'x', status: 'queued', slotKey: '2026-12-04@09:00', scheduledAt: missedAt }], now, options);
  assert.equal(result[0].date, '2026-12-04');
  assert.equal(result[0].time, '12:00');
});


test('does not reuse slot keys recorded in retry history', () => {
  const now = zonedDateTimeToEpoch('2026-12-04', '09:10', 'Asia/Jakarta');
  const result = scheduleNextSlot(now, [{ status: 'queued', slotHistory: ['2026-12-04@09:00'] }], options);
  assert.equal(result.time, '12:00');
});


test('moves to the next slot after the current 2-hour posting window closes', () => {
  const now = zonedDateTimeToEpoch('2026-12-04', '11:01', 'Asia/Jakarta');
  const result = scheduleNextSlot(now, [], options);
  assert.equal(result.time, '12:00');
});

test('uses the lunch slot immediately when discovery starts inside its window', () => {
  const now = zonedDateTimeToEpoch('2026-12-04', '13:15', 'Asia/Jakarta');
  const result = scheduleNextSlot(now, [], options);
  assert.equal(result.time, '12:00');
  assert.equal(result.scheduledAt, now);
});

test('at 19:00, elapsed 09:00 and 12:00 slots are skipped and active 18:00 is used', () => {
  const now = zonedDateTimeToEpoch('2026-12-04', '19:00', 'Asia/Jakarta');
  const result = scheduleNextSlot(now, [], options);
  assert.equal(result.date, '2026-12-04');
  assert.equal(result.time, '18:00');
  assert.equal(result.scheduledAt, now);
  assert.equal(result.lateStart, true);
});

test('at the exact end of the 18:00 window, next slot is tomorrow at 09:00', () => {
  const now = zonedDateTimeToEpoch('2026-12-04', '20:00', 'Asia/Jakarta');
  const result = scheduleNextSlot(now, [], options);
  assert.equal(result.date, '2026-12-05');
  assert.equal(result.time, '09:00');
});

test('at 21:00, all three daily posting windows are considered elapsed', () => {
  const now = zonedDateTimeToEpoch('2026-12-04', '21:00', 'Asia/Jakarta');
  const result = scheduleNextSlot(now, [], options);
  assert.equal(result.date, '2026-12-05');
  assert.equal(result.time, '09:00');
  assert.equal(result.lateStart, false);
});

test('does not re-use the current 18:00 slot when it is already reserved', () => {
  const now = zonedDateTimeToEpoch('2026-12-04', '19:00', 'Asia/Jakarta');
  const result = scheduleNextSlot(now, [{ status: 'published', slotKey: '2026-12-04@18:00' }], options);
  assert.equal(result.date, '2026-12-05');
  assert.equal(result.time, '09:00');
});

test('expires a late-start job based on slotAt rather than its later scheduledAt', () => {
  const slotAt = zonedDateTimeToEpoch('2026-12-04', '18:00', 'Asia/Jakarta');
  const scheduledAt = zonedDateTimeToEpoch('2026-12-04', '19:00', 'Asia/Jakarta');
  const now = zonedDateTimeToEpoch('2026-12-04', '20:01', 'Asia/Jakarta');
  const job = { id: 'late-job', status: 'queued', slotKey: '2026-12-04@18:00', date: '2026-12-04', time: '18:00', timeZone: 'Asia/Jakarta', slotAt, scheduledAt };
  const result = rescheduleMissedJobs([job], now, options);
  assert.equal(result[0].date, '2026-12-05');
  assert.equal(result[0].time, '09:00');
  assert.deepEqual(result[0].slotHistory, ['2026-12-04@18:00']);
});

test('a missed morning job at 19:00 can move to the active evening slot only once', () => {
  const morning = zonedDateTimeToEpoch('2026-12-04', '09:00', 'Asia/Jakarta');
  const now = zonedDateTimeToEpoch('2026-12-04', '19:00', 'Asia/Jakarta');
  const result = rescheduleMissedJobs([{ id: 'morning-job', status: 'queued', slotKey: '2026-12-04@09:00', date: '2026-12-04', time: '09:00', timeZone: 'Asia/Jakarta', slotAt: morning, scheduledAt: morning }], now, options);
  assert.equal(result[0].date, '2026-12-04');
  assert.equal(result[0].time, '18:00');
  assert.equal(result[0].scheduledAt, now);
});

test('rejects malformed slots, overlapping windows, and invalid dates', () => {
  assert.throws(() => scheduleNextSlot(Date.now(), [], { ...options, slots: ['09:00', '09:00', '18:00'] }), /duplikat/);
  assert.throws(() => zonedDateTimeToEpoch('2026-02-30', '09:00', 'Asia/Jakarta'), /Tanggal/);
  assert.throws(() => scheduleNextSlot(Date.now(), [], { ...options, windowMinutes: 181 }), /windowMinutes/);
});


function validQueueJob(overrides = {}) {
  const slotAt = zonedDateTimeToEpoch('2026-12-05', '09:00', 'Asia/Jakarta');
  return {
    id: '12345678-abcd-4abc-8abc-123456789abc',
    url: 'https://www.instagram.com/reel/ABC123/',
    date: '2026-12-05', time: '09:00', timeZone: 'Asia/Jakarta',
    slotKey: '2026-12-05@09:00', slotAt, scheduledAt: slotAt,
    rawFile: 'downloads/instagram/source.mp4',
    editedFile: 'downloads/instagram/source-xarvionex.mp4',
    sourceCaption: 'caption #robotic', status: 'queued', attempts: 0,
    ...overrides
  };
}

test('validates a well-formed persistent publishing queue', () => {
  const result = validatePublishingQueue({ jobs: [validQueueJob()] }, { windowMinutes: 120 });
  assert.equal(result.schemaVersion, 2);
  assert.equal(result.jobs.length, 1);
});

test('validates manual publish request metadata and rejects partial metadata', () => {
  const job = validQueueJob({
    manualPublishRequestId: '12345678-abcd-4abc-8abc-123456789abc',
    manualPublishRequestedAt: '2026-12-05T01:00:00.000Z'
  });
  assert.equal(validatePublishingQueue({ jobs: [job] }, options).jobs[0].manualPublishRequestId, job.manualPublishRequestId);
  assert.throws(() => validatePublishingQueue({ jobs: [validQueueJob({ manualPublishRequestId: job.manualPublishRequestId })] }, options), /metadata permintaan upload manual/);
});

test('fails closed on duplicate active URLs and duplicate slot assignments', () => {
  const first = validQueueJob();
  const second = validQueueJob({ id: '22345678-abcd-4abc-8abc-123456789abc', slotKey: '2026-12-05@09:00' });
  assert.throws(() => validatePublishingQueue({ jobs: [first, second] }), /menduplikasi URL/);
  const third = validQueueJob({ id: '32345678-abcd-4abc-8abc-123456789abc', url: 'https://instagram.com/reel/XYZ789/', rawFile: 'downloads/instagram/third.mp4', editedFile: 'downloads/instagram/third-xarvionex.mp4' });
  assert.throws(() => validatePublishingQueue({ jobs: [first, third] }), /berbenturan/);
});

test('rejects file paths that attempt to leave the project directory', () => {
  assert.throws(() => validatePublishingQueue({ jobs: [validQueueJob({ rawFile: '../../outside.mp4' })] }), /path file yang tidak aman/);
  assert.throws(() => validatePublishingQueue({ jobs: [validQueueJob({ editedFile: '/tmp/edited.mp4' })] }), /path file yang tidak aman/);
});

test('rejects photo URLs and invalid schedule timestamps in the queue', () => {
  assert.throws(() => validatePublishingQueue({ jobs: [validQueueJob({ url: 'https://www.instagram.com/p/PHOTO123/' })] }), /URL Instagram Reel/);
  assert.throws(() => validatePublishingQueue({ jobs: [validQueueJob({ scheduledAt: 0 })] }), /di luar jendela slot/);
});

test('daily slot inspection explicitly labels elapsed, active and upcoming windows at 19:00', () => {
  const now = zonedDateTimeToEpoch('2026-12-04', '19:00', 'Asia/Jakarta');
  const states = inspectDailySlots(now, [], options);
  assert.deepEqual(states.map(item => item.status), ['expired', 'expired', 'active']);
  assert.equal(getZonedParts(states[2].slotEnd, 'Asia/Jakarta').time, '20:00');
});

test('rejects queue entries outside configured daily slots and malformed schema versions', () => {
  assert.throws(() => validatePublishingQueue({ schemaVersion: 99, jobs: [] }), /tidak didukung/);
  const offSlot = validQueueJob({ time: '10:00', slotKey: '2026-12-05@10:00', slotAt: zonedDateTimeToEpoch('2026-12-05', '10:00', 'Asia/Jakarta'), scheduledAt: zonedDateTimeToEpoch('2026-12-05', '10:00', 'Asia/Jakarta') });
  assert.throws(() => validatePublishingQueue({ jobs: [offSlot] }), /tidak ada dalam konfigurasi/);
});


test('startup at 19:00 reassigns missed morning and lunch jobs to 18:00 then tomorrow 09:00', () => {
  const at = time => zonedDateTimeToEpoch('2026-12-04', time, 'Asia/Jakarta');
  const now = at('19:00');
  const morning = validQueueJob({
    id: '42345678-abcd-4abc-8abc-123456789abc',
    url: 'https://www.instagram.com/reel/MORNING1/',
    date: '2026-12-04', time: '09:00', slotKey: '2026-12-04@09:00',
    slotAt: at('09:00'), scheduledAt: at('09:00')
  });
  const lunch = validQueueJob({
    id: '52345678-abcd-4abc-8abc-123456789abc',
    url: 'https://www.instagram.com/reel/LUNCH001/',
    date: '2026-12-04', time: '12:00', slotKey: '2026-12-04@12:00',
    slotAt: at('12:00'), scheduledAt: at('12:00'),
    rawFile: 'downloads/instagram/lunch.mp4', editedFile: 'downloads/instagram/lunch-xarvionex.mp4'
  });
  const result = rescheduleMissedJobs([morning, lunch], now, options);
  assert.deepEqual(result.map(job => `${job.date}@${job.time}`), ['2026-12-04@18:00', '2026-12-05@09:00']);
  assert.equal(result[0].scheduledAt, now);
});

test('startup at 20:00 moves all three elapsed slots to tomorrow without backfilling today', () => {
  const now = zonedDateTimeToEpoch('2026-12-04', '20:00', 'Asia/Jakarta');
  const times = ['09:00', '12:00', '18:00'];
  const jobs = times.map((time, index) => {
    const slotAt = zonedDateTimeToEpoch('2026-12-04', time, 'Asia/Jakarta');
    return validQueueJob({
      id: `${6 + index}2345678-abcd-4abc-8abc-123456789abc`,
      url: `https://www.instagram.com/reel/ELAPSED${index}/`,
      date: '2026-12-04', time, slotKey: `2026-12-04@${time}`, slotAt, scheduledAt: slotAt,
      rawFile: `downloads/instagram/elapsed-${index}.mp4`,
      editedFile: `downloads/instagram/elapsed-${index}-xarvionex.mp4`
    });
  });
  const result = rescheduleMissedJobs(jobs, now, options);
  assert.deepEqual(result.map(job => `${job.date}@${job.time}`), ['2026-12-05@09:00', '2026-12-05@12:00', '2026-12-05@18:00']);
});

test('rejects unsafe reuse of the same original and edited media path', () => {
  const job = validQueueJob({ editedFile: 'downloads/instagram/source.mp4' });
  assert.throws(() => validatePublishingQueue({ jobs: [job] }), /file asli dan file edit yang sama/);
});

test('requires the edited media path to use MP4 output', () => {
  const job = validQueueJob({ editedFile: 'downloads/instagram/source-edited.mov' });
  assert.throws(() => validatePublishingQueue({ jobs: [job] }), /hasil edit wajib MP4/);
});

test('rejects invalid, duplicated, or non-slot historical slot keys', () => {
  assert.throws(() => validatePublishingQueue({ jobs: [validQueueJob({ slotHistory: ['2026-12-04@10:00'] })] }), /slotHistory yang tidak valid/);
  assert.throws(() => validatePublishingQueue({ jobs: [validQueueJob({ slotHistory: ['2026-12-04@09:00', '2026-12-04@09:00'] })] }), /slotHistory yang tidak valid/);
});

test('rejects a current slot that another queue item already records as historical', () => {
  const first = validQueueJob({ slotHistory: ['2026-12-04@12:00'] });
  const second = validQueueJob({
    id: '72345678-abcd-4abc-8abc-123456789abc',
    url: 'https://www.instagram.com/reel/HISTORY02/',
    rawFile: 'downloads/instagram/history2.mp4', editedFile: 'downloads/instagram/history2-xarvionex.mp4',
    date: '2026-12-04', time: '12:00', slotKey: '2026-12-04@12:00',
    slotAt: zonedDateTimeToEpoch('2026-12-04', '12:00', 'Asia/Jakarta'),
    scheduledAt: zonedDateTimeToEpoch('2026-12-04', '12:00', 'Asia/Jakarta')
  });
  assert.throws(() => validatePublishingQueue({ jobs: [first, second] }), /berbenturan/);
});


test('accepts a fresh empty queue with a null updatedAt marker', () => {
  const result = validatePublishingQueue({ schemaVersion: 2, jobs: [], updatedAt: null });
  assert.equal(result.jobs.length, 0);
});

test('rejects a malformed queue updatedAt marker', () => {
  assert.throws(() => validatePublishingQueue({ schemaVersion: 2, jobs: [], updatedAt: 'not-a-date' }), /updatedAt/);
});

test('accepts a one-off manual upload at a custom minute outside the three daily slots', () => {
  const slotAt = zonedDateTimeToEpoch('2026-12-05', '09:05', 'Asia/Jakarta');
  const job = validQueueJob({
    date: '2026-12-05', time: '09:05', slotKey: '2026-12-05@09:05',
    slotAt, scheduledAt: slotAt + 30_000,
    manualSchedule: true, preserveFiles: true
  });
  const result = validatePublishingQueue({ jobs: [job] }, options);
  assert.equal(result.jobs[0].manualSchedule, true);
  assert.equal(result.jobs[0].preserveFiles, true);
});

test('marks an overdue one-off manual upload for review instead of moving it to a routine slot', () => {
  const slotAt = zonedDateTimeToEpoch('2026-12-05', '09:05', 'Asia/Jakarta');
  const job = validQueueJob({
    date: '2026-12-05', time: '09:05', slotKey: '2026-12-05@09:05',
    slotAt, scheduledAt: slotAt + 30_000, manualSchedule: true
  });
  const result = rescheduleMissedJobs([job], slotAt + 121 * 60_000, options);
  assert.equal(result[0].status, 'needs_review');
  assert.equal(result[0].time, '09:05');
  assert.match(result[0].lastError, /Jadwal manual terlewat/);
});

test('preserves the original fixed slot while an explicit manual publish request is pending', () => {
  const slotAt = zonedDateTimeToEpoch('2026-12-04', '09:00', 'Asia/Jakarta');
  const job = validQueueJob({
    date: '2026-12-04', time: '09:00', slotKey: '2026-12-04@09:00',
    slotAt, scheduledAt: slotAt + 30_000,
    manualPublishRequestId: '12345678-abcd-4abc-8abc-123456789abc',
    manualPublishRequestedAt: new Date(slotAt + 30_000).toISOString()
  });
  const now = slotAt + 4 * 60 * 60_000;
  const [result] = rescheduleMissedJobs([job], now, options);
  assert.equal(result.slotKey, '2026-12-04@09:00');
  assert.equal(result.scheduledAt, job.scheduledAt);
  assert.equal(result.status, 'queued');
});


test('pending approval jobs are visible but never due for publication', () => {
  const jobs = [
    { id: 'approval', status: 'pending_approval', scheduledAt: 1 },
    { id: 'ready', status: 'queued', scheduledAt: 2 }
  ];
  assert.deepEqual(getUpcomingJobs(jobs).map(job => job.id), ['approval', 'ready']);
  assert.deepEqual(getDueJobs(jobs, 10).map(job => job.id), ['ready']);
});

test('pending approval jobs reserve their assigned slot', () => {
  const now = zonedDateTimeToEpoch('2026-12-04', '09:00', 'Asia/Jakarta');
  const pending = {
    status: 'pending_approval',
    slotKey: '2026-12-04@09:00'
  };
  const next = scheduleNextSlot(now, [pending], options);
  assert.equal(next.time, '12:00');
});

test('pending approval jobs are not silently rescheduled after their slot expires', () => {
  const slotAt = zonedDateTimeToEpoch('2026-12-04', '09:00', 'Asia/Jakarta');
  const now = zonedDateTimeToEpoch('2026-12-04', '13:00', 'Asia/Jakarta');
  const pending = {
    id: 'pending-job', status: 'pending_approval',
    date: '2026-12-04', time: '09:00', timeZone: 'Asia/Jakarta',
    slotKey: '2026-12-04@09:00', slotAt, scheduledAt: slotAt
  };
  const [result] = rescheduleMissedJobs([pending], now, options);
  assert.equal(result.status, 'pending_approval');
  assert.equal(result.slotKey, pending.slotKey);
});

test('persistent queue accepts pending approval status', () => {
  const result = validatePublishingQueue({ jobs: [validQueueJob({ status: 'pending_approval' })] }, options);
  assert.equal(result.jobs[0].status, 'pending_approval');
});


test('keeps the Saved Reels source label out of the validated hashtag field', () => {
  const candidate = { source: 'saved_reels', hashtag: 'Saved Reels' };
  assert.deepEqual(getQueueAttribution(candidate), { source: 'saved_reels' });
  assert.equal(getQueueAttributionLabel(candidate), 'Saved Reels');
});

test('preserves a real hashtag when a candidate is also found in Saved Reels', () => {
  const candidate = { source: 'saved_reels', hashtag: '#robotic' };
  assert.deepEqual(getQueueAttribution(candidate), candidate);
  assert.equal(getQueueAttributionLabel(candidate), '#robotic');
});

test('formats non-hashtag source labels without inventing hashtag metadata', () => {
  const candidate = { source: 'saved_reels' };
  assert.deepEqual(getQueueAttribution(candidate), { source: 'saved_reels' });
  assert.equal(getQueueAttributionLabel(candidate), 'Saved Reels');
});


test('queue validator accepts valid migrated backlog and pre-slot metadata', () => {
  const job = validQueueJob({
    backlogOriginalSlotKey: '2026-12-25@09:00',
    backlogOriginalSlotAt: zonedDateTimeToEpoch('2026-12-25', '09:00', 'Asia/Jakarta'),
    backlogRecoveryStatus: 'pending',
    backlogNextAttemptAt: '2026-12-29T08:00:00.000Z'
  });
  job.preparationCycleKey = job.slotKey;
  assert.equal(validatePublishingQueue({ jobs: [job] }, options).jobs[0].backlogRecoveryStatus, 'pending');
});

test('queue validator rejects inconsistent migrated backlog metadata', () => {
  const job = validQueueJob({
    backlogOriginalSlotKey: '2026-12-25@09:00',
    backlogOriginalSlotAt: zonedDateTimeToEpoch('2026-12-25', '12:00', 'Asia/Jakarta'),
    backlogRecoveryStatus: 'pending'
  });
  assert.throws(() => validatePublishingQueue({ jobs: [job] }, options), /slot backlog/i);
});


test('rescheduleMissedJobs preserves backlog jobs for the catch-up worker', () => {
  const now = zonedDateTimeToEpoch('2026-12-29', '15:00', 'Asia/Jakarta');
  const job = validQueueJob({
    backlogOriginalSlotKey: '2026-12-25@09:00',
    backlogOriginalSlotAt: zonedDateTimeToEpoch('2026-12-25', '09:00', 'Asia/Jakarta'),
    backlogRecoveryStatus: 'pending'
  });
  const result = rescheduleMissedJobs([job], now, options);
  assert.equal(result[0].slotKey, job.slotKey);
  assert.equal(result[0].backlogRecoveryStatus, 'pending');
});
