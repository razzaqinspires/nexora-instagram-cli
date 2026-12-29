import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_QUEUE_DRAIN_INTERVAL_MS,
  getQueueDrainJobs,
  getMissedQueueDrainJobs,
  getQueueDrainWaitMs
} from '../src/instagram-queue-drain.js';

test('backlog drain selects only QUEUED jobs and leaves review states untouched', () => {
  const jobs = [
    { id: 'later', status: 'queued', scheduledAt: 9000 },
    { id: 'review', status: 'needs_review', scheduledAt: 100 },
    { id: 'pending', status: 'pending_approval', scheduledAt: 50 },
    { id: 'published', status: 'published', scheduledAt: 10 },
    { id: 'earlier', status: 'queued', scheduledAt: 1000 }
  ];

  assert.deepEqual(getQueueDrainJobs(jobs).map(job => job.id), ['earlier', 'later']);
  assert.deepEqual(jobs.map(job => job.status), ['queued', 'needs_review', 'pending_approval', 'published', 'queued']);
});

test('explicit manual queue requests keep priority during backlog drain', () => {
  const jobs = [
    { id: 'scheduled', status: 'queued', scheduledAt: 10 },
    {
      id: 'manual-later',
      status: 'queued',
      scheduledAt: 9000,
      manualPublishRequestId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      manualPublishRequestedAt: '2026-12-29T00:02:00.000Z'
    },
    {
      id: 'manual-first',
      status: 'queued',
      scheduledAt: 12000,
      manualPublishRequestId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      manualPublishRequestedAt: '2026-12-29T00:01:00.000Z'
    }
  ];

  assert.deepEqual(getQueueDrainJobs(jobs).map(job => job.id), ['manual-first', 'manual-later', 'scheduled']);
});

test('first backlog upload starts immediately and following upload waits five minutes after completion', () => {
  assert.equal(DEFAULT_QUEUE_DRAIN_INTERVAL_MS, 300000);
  assert.equal(getQueueDrainWaitMs(null, 1000), 0);
  assert.equal(getQueueDrainWaitMs(10_000, 10_000), 300000);
  assert.equal(getQueueDrainWaitMs(10_000, 70_000), 240000);
  assert.equal(getQueueDrainWaitMs(10_000, 310_000), 0);
});

test('backlog cooldown validates unsafe time values and intervals', () => {
  assert.throws(() => getQueueDrainWaitMs(-1, 1000), /lastUploadFinishedAt/);
  assert.throws(() => getQueueDrainWaitMs(1000, Number.NaN), /now/);
  assert.throws(() => getQueueDrainWaitMs(1000, 1000, 0), /intervalMs/);
  assert.throws(() => getQueueDrainJobs({}), /array/);
});


test('continuous Autopilot backlog selects only queued routine jobs past their original slot window', () => {
  const now = 10_000_000;
  const windowMinutes = 120;
  const expiredSlotAt = now - windowMinutes * 60_000 - 1;
  const activeSlotAt = now - 30 * 60_000;
  const futureSlotAt = now + 60 * 60_000;
  const jobs = [
    { id: 'missed-a', status: 'queued', slotAt: expiredSlotAt, scheduledAt: expiredSlotAt },
    { id: 'active', status: 'queued', slotAt: activeSlotAt, scheduledAt: activeSlotAt },
    { id: 'future', status: 'queued', slotAt: futureSlotAt, scheduledAt: futureSlotAt },
    { id: 'manual', status: 'queued', manualSchedule: true, slotAt: expiredSlotAt, scheduledAt: expiredSlotAt },
    { id: 'pending', status: 'pending_approval', slotAt: expiredSlotAt, scheduledAt: expiredSlotAt },
    { id: 'review', status: 'needs_review', slotAt: expiredSlotAt, scheduledAt: expiredSlotAt }
  ];

  assert.deepEqual(getMissedQueueDrainJobs(jobs, now, windowMinutes).map(job => job.id), ['missed-a']);
  assert.deepEqual(jobs.map(job => job.status), ['queued', 'queued', 'queued', 'queued', 'pending_approval', 'needs_review']);
});

test('continuous Autopilot backlog respects the exact end of the original slot window', () => {
  const slotAt = 1_000_000;
  const windowMinutes = 120;
  const slotEnd = slotAt + windowMinutes * 60_000;
  const job = { id: 'boundary', status: 'queued', slotAt, scheduledAt: slotAt };

  assert.deepEqual(getMissedQueueDrainJobs([job], slotEnd - 1, windowMinutes), []);
  assert.deepEqual(getMissedQueueDrainJobs([job], slotEnd, windowMinutes).map(item => item.id), ['boundary']);
});

test('missed backlog selector validates its input and configured slot window', () => {
  assert.throws(() => getMissedQueueDrainJobs({}, 1000, 120), /array/);
  assert.throws(() => getMissedQueueDrainJobs([], Number.NaN, 120), /now/);
  assert.throws(() => getMissedQueueDrainJobs([], 1000, 0), /windowMinutes/);
  assert.throws(() => getMissedQueueDrainJobs([], 1000, 241), /windowMinutes/);
});


test('missed backlog selector recovers jobs migrated by older schedulers with an upcoming slotAt', () => {
  const jobs = [
    {
      id: 'legacy-future',
      status: 'queued',
      scheduledAt: 9000,
      slotAt: 9000,
      slotHistory: ['2026-12-25@09:00'],
      timeZone: 'Asia/Jakarta',
      backlogOriginalSlotAt: 1_000_000,
      backlogOriginalSlotKey: '2026-12-25@09:00',
      backlogRecoveryStatus: 'pending'
    },
    { id: 'ordinary-future', status: 'queued', scheduledAt: 10_060_000, slotAt: 10_060_000 },
    { id: 'review', status: 'needs_review', scheduledAt: 100, backlogRecoveryStatus: 'pending' }
  ];
  assert.deepEqual(getMissedQueueDrainJobs(jobs, 10_000_000, 120).map(job => job.id), ['legacy-future']);
});

test('missed backlog selector retains original schedule priority after rescheduling', () => {
  const jobs = [
    { id: 'older', status: 'queued', scheduledAt: 9000, slotAt: 9000, backlogOriginalSlotAt: 1000, backlogRecoveryStatus: 'pending' },
    { id: 'newer', status: 'queued', scheduledAt: 8000, slotAt: 8000, backlogOriginalSlotAt: 2000, backlogRecoveryStatus: 'pending' }
  ];
  assert.deepEqual(getMissedQueueDrainJobs(jobs, 10000, 120).map(job => job.id), ['older', 'newer']);
});

test('missed backlog selector honors a persisted five-minute retry cooldown', () => {
  const jobs = [{
    id: 'cooldown',
    status: 'queued',
    scheduledAt: 100,
    slotAt: 100,
    backlogOriginalSlotAt: 100,
    backlogRecoveryStatus: 'pending',
    backlogNextAttemptAt: new Date(10_000 + 300_000).toISOString()
  }];
  assert.deepEqual(getMissedQueueDrainJobs(jobs, 10_000, 120), []);
  assert.deepEqual(getMissedQueueDrainJobs(jobs, 310_000, 120).map(job => job.id), ['cooldown']);
});
