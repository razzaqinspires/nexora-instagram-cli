import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const DEFAULT_TIMEOUT_MS = 45 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 200;
const DEFAULT_STALE_AFTER_MS = 60 * 1000;
const processQueues = new Map();

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function sanitizeOperation(value) {
  return String(value || 'Instagram operation')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100) || 'Instagram operation';
}

async function acquireProcessMutex(key) {
  const previous = processQueues.get(key) || Promise.resolve();
  let releaseCurrent;
  const current = new Promise(resolve => { releaseCurrent = resolve; });
  const tail = previous.then(() => current);
  processQueues.set(key, tail);
  await previous;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    releaseCurrent();
    if (processQueues.get(key) === tail) processQueues.delete(key);
  };
}

async function readLockInfo(lockPath) {
  try {
    const stat = await fs.stat(lockPath);
    let owner = null;
    try {
      owner = JSON.parse(await fs.readFile(path.join(lockPath, 'owner.json'), 'utf8'));
    } catch {
      // A just-created lock directory may not have its owner record yet.
    }
    return { owner, modifiedAt: stat.mtimeMs };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function isProcessAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return null;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'ESRCH' ? false : true;
  }
}

function isStaleLock(info, staleAfterMs) {
  if (!info) return false;
  const ownerPidState = isProcessAlive(info.owner?.pid);
  const workerPidState = isProcessAlive(info.owner?.workerPid);
  // The Python worker can outlive its Node.js parent if the parent is killed.
  // Never reclaim the lock while either registered process is still alive.
  if (ownerPidState === true || workerPidState === true) return false;
  if (ownerPidState === false || workerPidState === false) return true;
  return Date.now() - info.modifiedAt >= staleAfterMs;
}

async function tryReclaimStaleLock(lockPath, observedInfo, staleAfterMs) {
  const reclaimPath = lockPath + '.reclaim';
  try {
    await fs.mkdir(reclaimPath, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }

  try {
    const currentInfo = await readLockInfo(lockPath);
    if (!currentInfo) return false;

    const observedToken = observedInfo.owner?.token;
    const currentToken = currentInfo.owner?.token;
    if (observedToken ? currentToken !== observedToken : Boolean(currentToken)) return false;
    if (!isStaleLock(currentInfo, staleAfterMs)) return false;

    const quarantinePath = lockPath + '.stale-' + randomUUID();
    try {
      await fs.rename(lockPath, quarantinePath);
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
    await fs.rm(quarantinePath, { recursive: true, force: true });
    return true;
  } finally {
    await fs.rm(reclaimPath, { recursive: true, force: true }).catch(() => {});
  }
}

async function acquireFileLock(root, operation, {
  timeoutMs,
  pollIntervalMs,
  staleAfterMs,
  onWait
}) {
  const dataDirectory = path.join(root, 'data');
  const lockPath = path.join(dataDirectory, '.instagram-session-lock');
  await fs.mkdir(dataDirectory, { recursive: true, mode: 0o700 });

  const token = randomUUID();
  const owner = {
    schemaVersion: 1,
    pid: process.pid,
    workerPid: null,
    token,
    operation,
    startedAt: new Date().toISOString()
  };
  const ownerPath = path.join(lockPath, 'owner.json');
  const startedWaitingAt = Date.now();
  let waitReported = false;

  while (true) {
    try {
      await fs.mkdir(lockPath, { mode: 0o700 });
      try {
        await fs.writeFile(ownerPath, JSON.stringify(owner) + '\n', {
          encoding: 'utf8',
          mode: 0o600,
          flag: 'wx'
        });
        if (process.platform !== 'win32') {
          await fs.chmod(ownerPath, 0o600).catch(() => {});
          await fs.chmod(lockPath, 0o700).catch(() => {});
        }
      } catch (error) {
        await fs.rm(lockPath, { recursive: true, force: true }).catch(() => {});
        throw error;
      }

      const registerWorkerPid = (pid = null) => {
        if (pid !== null && (!Number.isSafeInteger(pid) || pid < 1)) {
          throw new TypeError('Registered Instagram worker PID must be a positive integer or null.');
        }
        const currentOwner = JSON.parse(fsSync.readFileSync(ownerPath, 'utf8'));
        if (currentOwner.token !== token) return false;
        const temporary = ownerPath + '.' + process.pid + '.' + randomUUID() + '.tmp';
        try {
          fsSync.writeFileSync(temporary, JSON.stringify({ ...currentOwner, workerPid: pid }) + '\\n', {
            encoding: 'utf8',
            mode: 0o600,
            flag: 'wx'
          });
          fsSync.renameSync(temporary, ownerPath);
          if (process.platform !== 'win32') fsSync.chmodSync(ownerPath, 0o600);
          return true;
        } catch (error) {
          try { fsSync.rmSync(temporary, { force: true }); } catch { /* best-effort temp cleanup */ }
          throw error;
        }
      };

      const release = async () => {
        const currentInfo = await readLockInfo(lockPath);
        if (currentInfo?.owner?.token !== token) return;
        await fs.rm(lockPath, { recursive: true, force: true });
      };
      release.registerWorkerPid = registerWorkerPid;
      return release;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }

    const info = await readLockInfo(lockPath);
    if (info && isStaleLock(info, staleAfterMs)) {
      await tryReclaimStaleLock(lockPath, info, staleAfterMs);
      continue;
    }

    const waitedMs = Date.now() - startedWaitingAt;
    if (waitedMs >= timeoutMs) {
      const ownerDescription = info?.owner?.pid
        ? ' PID ' + info.owner.pid + ' (' + sanitizeOperation(info.owner.operation) + ')'
        : ' pemilik lock belum dapat diidentifikasi';
      const error = new Error('Timeout menunggu Instagram session lock setelah ' + waitedMs + ' ms;' + ownerDescription + '. Pastikan tidak ada proses aktif lain sebelum menangani lock.');
      error.code = 'IG_SESSION_LOCK_TIMEOUT';
      error.lockOwner = info?.owner || null;
      throw error;
    }

    if (!waitReported && waitedMs >= 1000) {
      waitReported = true;
      try { onWait?.({ owner: info?.owner || null, waitedMs, lockPath }); } catch { /* diagnostics must not break lock acquisition */ }
    }
    await sleep(Math.min(pollIntervalMs, Math.max(1, timeoutMs - waitedMs)));
  }
}

/**
 * Serialize all authenticated Instagram API operations for this project.
 * The in-process FIFO mutex prevents local overlap; the atomic directory lock
 * also coordinates separate CLI/Termux processes sharing the same project.
 */
export async function withInstagramSessionLock(root, operation, callback, options = {}) {
  if (typeof root !== 'string' || !root.trim()) throw new TypeError('Project root is required for the Instagram session lock.');
  if (typeof callback !== 'function') throw new TypeError('Instagram session lock callback must be a function.');

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new RangeError('Instagram session lock timeoutMs must be a positive integer.');
  if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 10 || pollIntervalMs > 5000) throw new RangeError('Instagram session lock pollIntervalMs must be between 10 and 5000.');
  if (!Number.isInteger(staleAfterMs) || staleAfterMs < 1000) throw new RangeError('Instagram session lock staleAfterMs must be at least 1000.');

  const resolvedRoot = path.resolve(root);
  const lockKey = path.join(resolvedRoot, 'data', '.instagram-session-lock');
  const safeOperation = sanitizeOperation(operation);
  const releaseLocal = await acquireProcessMutex(lockKey);
  let releaseFile = null;
  let result;
  let taskError = null;
  let releaseError = null;

  try {
    releaseFile = await acquireFileLock(resolvedRoot, safeOperation, {
      timeoutMs, pollIntervalMs, staleAfterMs, onWait: options.onWait
    });
    result = await callback({ registerWorkerPid: releaseFile.registerWorkerPid });
  } catch (error) {
    taskError = error;
  } finally {
    if (releaseFile) {
      try { await releaseFile(); } catch (error) { releaseError = error; }
    }
    releaseLocal();
  }

  if (taskError) {
    if (releaseError && taskError && typeof taskError === 'object') taskError.lockReleaseError = releaseError.message;
    throw taskError;
  }
  if (releaseError) throw new Error('Instagram session lock could not be released: ' + releaseError.message, { cause: releaseError });
  return result;
}
