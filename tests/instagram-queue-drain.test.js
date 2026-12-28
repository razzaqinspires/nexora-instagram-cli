import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_QUEUE_DRAIN_INTERVAL_MS,
  getQueueDrainJobs,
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
