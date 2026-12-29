import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcilePublishingQueue } from '../src/instagram-queue-reconciliation.js';

const reel = code => `https://www.instagram.com/reel/${code}/`;

test('marks a queued job published when durable upload history confirms its URL', () => {
  const jobs = [{ id: 'queued001', url: reel('ABC123'), status: 'queued', backlogOriginalSlotAt: 100 }];
  const result = reconcilePublishingQueue(jobs, [reel('ABC123')], { now: 200 });
  assert.equal(jobs[0].status, 'published');
  assert.equal(jobs[0].backlogRecoveryStatus, 'published');
  assert.equal(jobs[0].reconciliationReason, 'uploaded_history_match');
  assert.equal(result.publishedFromHistory, 1);
});

test('restores a missing upload-history entry from a queue record already confirmed published', () => {
  const jobs = [{ id: 'published1', url: reel('ABC124'), status: 'published', publishedAt: '2026-12-29T00:00:00.000Z' }];
  const result = reconcilePublishingQueue(jobs, [], { now: 200 });
  assert.deepEqual(result.uploadedUrls, [reel('ABC124')]);
  assert.equal(result.restoredHistoryFromQueue, 1);
});

test('keeps ambiguous uploading and needs-review jobs blocked without confirmation evidence', () => {
  const jobs = [
    { id: 'uploading1', url: reel('ABC125'), status: 'uploading' },
    { id: 'review001', url: reel('ABC126'), status: 'needs_review' }
  ];
  const result = reconcilePublishingQueue(jobs, [], { now: 200 });
  assert.deepEqual(jobs.map(job => job.status), ['uploading', 'needs_review']);
  assert.equal(result.unresolvedAmbiguous, 2);
  assert.equal(result.changed, false);
});

test('does not reconcile cancelled jobs and is idempotent', () => {
  const jobs = [
    { id: 'cancel001', url: reel('ABC127'), status: 'cancelled' },
    { id: 'queued001', url: reel('ABC128'), status: 'queued' }
  ];
  const first = reconcilePublishingQueue(jobs, [reel('ABC127'), reel('ABC128')], { now: 200 });
  const second = reconcilePublishingQueue(jobs, first.uploadedUrls, { now: 300 });
  assert.equal(jobs[0].status, 'cancelled');
  assert.equal(jobs[1].status, 'published');
  assert.equal(first.publishedFromHistory, 1);
  assert.equal(second.publishedFromHistory, 0);
  assert.equal(second.changed, false);
});
