import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const JOB_ID_PATTERN = /^[A-Za-z0-9-]{8,80}$/;
const REQUEST_FILE_PATTERN = /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.request\.json$/i;

function assertDirectory(directory) {
  if (typeof directory !== 'string' || !directory.trim() || !path.isAbsolute(directory)) {
    throw new Error('Direktori manual upload harus berupa path absolut.');
  }
  const absolute = path.resolve(directory);
  if (fs.existsSync(absolute)) {
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error('Direktori manual upload harus berupa direktori biasa dan tidak boleh symlink.');
    }
  }
  return absolute;
}

function writeJsonAtomically(file, value) {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  let descriptor;
  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(descriptor, `${JSON.stringify(value, null, 2)}\n`);
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporary, file);
  } catch (error) {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

/**
 * Creates a durable request in a per-request file. It never edits the publishing
 * queue; only the single Autopilot worker is allowed to mutate queue state.
 */
export function createManualPublishRequest({ directory, jobId, requestedAt = Date.now() } = {}) {
  if (typeof jobId !== 'string' || !JOB_ID_PATTERN.test(jobId)) {
    throw new Error('ID job manual upload tidak valid.');
  }
  if (!Number.isSafeInteger(requestedAt) || requestedAt < 0) {
    throw new Error('Waktu permintaan manual upload tidak valid.');
  }

  const target = assertDirectory(directory);
  fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  if (fs.lstatSync(target).isSymbolicLink()) {
    throw new Error('Direktori manual upload tidak boleh berupa symlink.');
  }

  const request = {
    schemaVersion: 1,
    requestId: randomUUID(),
    jobId,
    requestedAt: new Date(requestedAt).toISOString()
  };
  const file = path.join(target, `${request.requestId}.request.json`);
  writeJsonAtomically(file, request);
  return { ...request, file };
}

/**
 * Applies requests inside the scheduler process, then archives each request.
 * Persisting the queue before archiving makes crash recovery idempotent.
 */
export function processManualPublishRequests({
  directory,
  jobs,
  persist,
  onResult = () => {},
  limit = 100
} = {}) {
  if (!Array.isArray(jobs)) throw new Error('Daftar job untuk manual upload harus berupa array.');
  if (typeof persist !== 'function') throw new Error('Callback persist manual upload wajib tersedia.');
  if (typeof onResult !== 'function') throw new Error('Callback hasil manual upload tidak valid.');
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('Batas pemrosesan manual upload tidak valid.');

  const target = assertDirectory(directory);
  if (!fs.existsSync(target)) return { accepted: 0, rejected: 0, pending: 0, scanned: 0 };
  const entries = fs.readdirSync(target, { withFileTypes: true })
    .filter(entry => entry.isFile() && REQUEST_FILE_PATTERN.test(entry.name))
    .map(entry => entry.name)
    .sort()
    .slice(0, limit);

  const stats = { accepted: 0, rejected: 0, pending: 0, scanned: entries.length };
  for (const name of entries) {
    const match = REQUEST_FILE_PATTERN.exec(name);
    if (!match) continue;
    const requestId = match[1];
    const source = path.join(target, name);
    let request;

    try {
      const stat = fs.lstatSync(source);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 16 * 1024) {
        throw new Error('File permintaan bukan file biasa atau melebihi batas ukuran.');
      }
      request = JSON.parse(fs.readFileSync(source, 'utf8'));
      if (!request || typeof request !== 'object' || Array.isArray(request)
        || request.schemaVersion !== 1
        || request.requestId !== requestId
        || !UUID_PATTERN.test(request.requestId)
        || typeof request.jobId !== 'string' || !JOB_ID_PATTERN.test(request.jobId)
        || typeof request.requestedAt !== 'string' || !Number.isFinite(Date.parse(request.requestedAt))) {
        throw new Error('Struktur permintaan manual upload tidak valid.');
      }
    } catch (error) {
      try { fs.renameSync(source, path.join(target, `${requestId}.invalid.json`)); } catch { /* Preserve unreadable request for manual inspection. */ }
      onResult({ outcome: 'invalid', requestId, reason: error.message });
      stats.rejected += 1;
      continue;
    }

    const job = jobs.find(item => item?.id === request.jobId);
    let outcome = 'rejected';
    let reason = 'job_not_found';

    if (job?.manualPublishRequestId === requestId
      && Number.isFinite(Date.parse(job.manualPublishRequestedAt))) {
      outcome = 'accepted';
      reason = 'already_applied';
    } else if (job?.status !== 'queued') {
      reason = job ? `job_status_${String(job.status || 'unknown')}` : 'job_not_found';
    } else if (job.manualPublishRequestId || job.manualPublishRequestedAt) {
      reason = 'another_manual_request_is_already_attached';
    } else {
      job.manualPublishRequestId = requestId;
      job.manualPublishRequestedAt = request.requestedAt;
      try {
        persist();
        outcome = 'accepted';
        reason = 'request_attached';
      } catch (error) {
        delete job.manualPublishRequestId;
        delete job.manualPublishRequestedAt;
        stats.pending += 1;
        onResult({ outcome: 'pending', requestId, jobId: request.jobId, reason: error.message });
        continue;
      }
    }

    const archive = path.join(target, `${requestId}.${outcome}.json`);
    try {
      fs.renameSync(source, archive);
    } catch (error) {
      // The persisted request ID lets the next worker cycle safely recognize
      // the already-applied request without scheduling a second publication.
      onResult({ outcome: 'pending', requestId, jobId: request.jobId, reason: `archive_failed: ${error.message}` });
      stats.pending += 1;
      continue;
    }

    stats[outcome] += 1;
    onResult({ outcome, requestId, jobId: request.jobId, reason });
  }

  return stats;
}
