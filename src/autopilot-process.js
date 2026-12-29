import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';

function readProcessIds(output) {
  if (typeof output !== 'string' || !output.trim()) return null;
  const lines = output.split(/\r?\n/).filter(line => line.trim());
  if (lines.length < 2) return null;

  const header = lines[0].trim().split(/\s+/);
  const pidColumn = header.findIndex(column => column.toUpperCase() === 'PID');
  if (pidColumn < 0) return null;

  const ids = new Set();
  for (const line of lines.slice(1)) {
    const columns = line.trim().split(/\s+/);
    const pid = Number(columns[pidColumn]);
    if (Number.isSafeInteger(pid) && pid > 0) ids.add(pid);
  }
  return ids.size ? ids : null;
}

/**
 * Determine whether a PID is alive without treating EPERM as proof of life.
 * On Linux/Android, an EPERM result is cross-checked against procfs and the
 * system process list. If those sources cannot independently verify the
 * caller and target PID, the result remains unknown (fail closed).
 */
export function inspectProcessLiveness(pid, options = {}) {
  const {
    kill = process.kill,
    statSync = fs.statSync,
    runProcessList = spawnSync,
    procRoot = '/proc',
    selfPid = process.pid,
    platform = process.platform
  } = options;

  if (!Number.isSafeInteger(pid) || pid < 1) return 'unknown';

  try {
    kill(pid, 0);
    return 'alive';
  } catch (error) {
    if (error?.code === 'ESRCH') return 'dead';
    if (error?.code !== 'EPERM') return 'unknown';
  }

  if (platform !== 'linux' && platform !== 'android') return 'unknown';

  // A readable procfs self entry establishes that procfs is mounted and usable.
  try {
    statSync(path.join(procRoot, 'self', 'stat'));
  } catch {
    return 'unknown';
  }

  try {
    statSync(path.join(procRoot, String(pid), 'stat'));
    return 'alive';
  } catch (error) {
    if (error?.code !== 'ENOENT') return 'unknown';
  }

  // Termux/PRoot may deny kill(0) with EPERM even when the target PID is gone.
  // Require a successful process listing that also contains this Node process;
  // otherwise an incomplete/filtered process list must not reclaim the lock.
  let result;
  try {
    result = runProcessList('ps', ['-A'], {
      encoding: 'utf8',
      timeout: 2000,
      maxBuffer: 1024 * 1024,
      windowsHide: true
    });
  } catch {
    return 'unknown';
  }
  if (result?.error || result?.status !== 0) return 'unknown';

  const processIds = readProcessIds(result.stdout);
  if (!processIds || !Number.isSafeInteger(selfPid) || !processIds.has(selfPid)) return 'unknown';
  return processIds.has(pid) ? 'alive' : 'dead';
}
