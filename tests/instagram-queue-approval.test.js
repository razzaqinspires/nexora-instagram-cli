import test from 'node:test';
import assert from 'node:assert/strict';
import { approvePendingApprovalJob, rejectPendingApprovalJob } from '../src/instagram-queue-approval.js';

const id = '12345678-abcd-4abc-8abc-123456789abc';

test('approval promotes only the exact pending job to queued', () => {
  const jobs = [{ id, status: 'pending_approval' }];
  const job = approvePendingApprovalJob(jobs, id, '2026-12-16T07:00:00.000Z');
  assert.equal(job.status, 'queued');
  assert.equal(job.publicationApprovedAt, '2026-12-16T07:00:00.000Z');
});

test('approval rejects shortened IDs and non-pending jobs', () => {
  const jobs = [{ id, status: 'pending_approval' }];
  assert.throws(() => approvePendingApprovalJob(jobs, id.slice(0, 8)), /ID pekerjaan lengkap/);
  jobs[0].status = 'queued';
  assert.throws(() => approvePendingApprovalJob(jobs, id), /tidak menunggu persetujuan/);
});

test('rejection cancels the pending job without touching its prepared file paths', () => {
  const jobs = [{ id, status: 'pending_approval', rawFile: 'downloads/source.mp4', editedFile: 'downloads/edited.mp4' }];
  const job = rejectPendingApprovalJob(jobs, id, '2026-12-16T07:00:00.000Z');
  assert.equal(job.status, 'cancelled');
  assert.equal(job.publicationRejectedAt, '2026-12-16T07:00:00.000Z');
  assert.equal(job.rawFile, 'downloads/source.mp4');
  assert.equal(job.editedFile, 'downloads/edited.mp4');
});

test('rejected jobs cannot be approved later', () => {
  const jobs = [{ id, status: 'pending_approval' }];
  rejectPendingApprovalJob(jobs, id);
  assert.throws(() => approvePendingApprovalJob(jobs, id), /tidak menunggu persetujuan/);
});
