import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createManualPublishRequest, processManualPublishRequests } from '../src/instagram-manual-publish.js';

function makeDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-manual-publish-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('creates a durable request without mutating the publishing job', t => {
  const directory = makeDirectory(t);
  const job = { id: randomUUID(), status: 'queued' };
  const request = createManualPublishRequest({ directory, jobId: job.id, requestedAt: 1_800_000_000_000 });

  assert.equal(fs.existsSync(request.file), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(request.file, 'utf8')), {
    schemaVersion: 1,
    requestId: request.requestId,
    jobId: job.id,
    requestedAt: new Date(1_800_000_000_000).toISOString()
  });
  assert.deepEqual(job, { id: job.id, status: 'queued' });
});

test('applies one queued job request, persists before archiving, and is idempotent', t => {
  const directory = makeDirectory(t);
  const job = { id: randomUUID(), status: 'queued' };
  const request = createManualPublishRequest({ directory, jobId: job.id });
  let persists = 0;
  const results = [];
  const first = processManualPublishRequests({
    directory,
    jobs: [job],
    persist: () => { persists += 1; },
    onResult: result => results.push(result)
  });

  assert.deepEqual(first, { accepted: 1, rejected: 0, pending: 0, scanned: 1 });
  assert.equal(persists, 1);
  assert.equal(job.manualPublishRequestId, request.requestId);
  assert.equal(Date.parse(job.manualPublishRequestedAt), Date.parse(request.requestedAt));
  assert.equal(fs.existsSync(request.file), false);
  assert.equal(fs.existsSync(path.join(directory, request.requestId + '.accepted.json')), true);
  assert.equal(results[0].reason, 'request_attached');

  const second = processManualPublishRequests({
    directory,
    jobs: [job],
    persist: () => { persists += 1; }
  });
  assert.deepEqual(second, { accepted: 0, rejected: 0, pending: 0, scanned: 0 });
  assert.equal(persists, 1);
});

test('rejects requests for missing jobs and jobs outside queued state', t => {
  const directory = makeDirectory(t);
  const pending = { id: randomUUID(), status: 'pending_approval' };
  const missingRequest = createManualPublishRequest({ directory, jobId: randomUUID() });
  const pendingRequest = createManualPublishRequest({ directory, jobId: pending.id });
  const results = [];
  const result = processManualPublishRequests({
    directory,
    jobs: [pending],
    persist: () => assert.fail('Rejected requests must not persist queue changes.'),
    onResult: item => results.push(item)
  });

  assert.deepEqual(result, { accepted: 0, rejected: 2, pending: 0, scanned: 2 });
  assert.equal(fs.existsSync(path.join(directory, missingRequest.requestId + '.rejected.json')), true);
  assert.equal(fs.existsSync(path.join(directory, pendingRequest.requestId + '.rejected.json')), true);
  assert.equal(pending.status, 'pending_approval');
  assert.ok(results.some(item => item.reason === 'job_not_found'));
  assert.ok(results.some(item => item.reason === 'job_status_pending_approval'));
});

test('leaves a request pending when queue persistence fails', t => {
  const directory = makeDirectory(t);
  const job = { id: randomUUID(), status: 'queued' };
  const request = createManualPublishRequest({ directory, jobId: job.id });
  const result = processManualPublishRequests({
    directory,
    jobs: [job],
    persist: () => { throw new Error('fixture write failure'); }
  });

  assert.deepEqual(result, { accepted: 0, rejected: 0, pending: 1, scanned: 1 });
  assert.equal(job.manualPublishRequestId, undefined);
  assert.equal(job.manualPublishRequestedAt, undefined);
  assert.equal(fs.existsSync(request.file), true);
});
