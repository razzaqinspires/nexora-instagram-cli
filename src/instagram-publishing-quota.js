import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const DEFAULT_DAILY_PUBLISH_LIMIT = 5;
const LEDGER_RELATIVE_PATH = path.join('data', 'daily-publishing-ledger.json');

function validateLimit(limit) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new RangeError('dailyPublishLimit must be an integer between 1 and 100.');
  }
}

function getLocalDateKey(now, timeZone) {
  if (!Number.isFinite(now) || now < 0) throw new TypeError('now must be a non-negative finite timestamp.');
  if (typeof timeZone !== 'string' || !timeZone.trim()) throw new TypeError('timeZone must be a non-empty IANA timezone.');
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date(now));
  } catch (error) {
    throw new RangeError(`Invalid publishing timezone: ${timeZone}. ${error.message}`);
  }
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function resolveLedgerPath(root) {
  if (typeof root !== 'string' || !root.trim()) throw new TypeError('root must be a non-empty directory path.');
  const absoluteRoot = path.resolve(root);
  const file = path.resolve(absoluteRoot, LEDGER_RELATIVE_PATH);
  if (!file.startsWith(absoluteRoot + path.sep)) throw new Error('Daily publishing ledger path escaped the project root.');
  const directory = path.dirname(file);
  if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) {
    throw new Error('Daily publishing ledger directory must not be a symbolic link.');
  }
  if (fs.existsSync(file)) {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error('Daily publishing ledger must be a regular file, not a symbolic link or directory.');
    }
  }
  return file;
}

function readLedger(file) {
  if (!fs.existsSync(file)) return { schemaVersion: 1, entries: [] };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Daily publishing ledger is unreadable; publication is held to protect the daily limit: ${error.message}`);
  }
  if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.entries)) {
    throw new Error('Daily publishing ledger has an unsupported or invalid schema; publication is held.');
  }
  for (const entry of parsed.entries) {
    if (!entry || typeof entry.dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.dateKey)
      || typeof entry.attemptedAt !== 'string' || !Number.isFinite(Date.parse(entry.attemptedAt))) {
      throw new Error('Daily publishing ledger contains an invalid entry; publication is held.');
    }
  }
  return parsed;
}

function writeLedger(file, ledger) {
  const directory = path.dirname(file);
  fs.mkdirSync(directory, { recursive: true });
  if (fs.lstatSync(directory).isSymbolicLink()) throw new Error('Daily publishing ledger directory must not be a symbolic link.');
  const temporary = path.join(directory, `.daily-publishing-ledger.${process.pid}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(ledger, null, 2) + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    try { fs.rmSync(temporary, { force: true }); } catch { /* Preserve the primary write error. */ }
  }
}

export function getDailyPublishingQuota({
  root,
  timeZone = 'Asia/Jakarta',
  limit = DEFAULT_DAILY_PUBLISH_LIMIT,
  now = Date.now()
}) {
  validateLimit(limit);
  const dateKey = getLocalDateKey(now, timeZone);
  const file = resolveLedgerPath(root);
  const ledger = readLedger(file);
  const used = ledger.entries.filter(entry => entry.dateKey === dateKey).length;
  return { dateKey, timeZone, limit, used, remaining: Math.max(0, limit - used), file };
}

/**
 * Persist a conservative reservation immediately before the Instagram API
 * request. Failed or ambiguous attempts still consume a daily slot so a
 * retry cannot accidentally exceed the configured publication cap.
 */
export function reserveDailyPublishingAttempt({
  root,
  timeZone = 'Asia/Jakarta',
  limit = DEFAULT_DAILY_PUBLISH_LIMIT,
  now = Date.now(),
  source = 'instagram-upload'
}) {
  validateLimit(limit);
  const dateKey = getLocalDateKey(now, timeZone);
  const file = resolveLedgerPath(root);
  const ledger = readLedger(file);
  const used = ledger.entries.filter(entry => entry.dateKey === dateKey).length;
  if (used >= limit) {
    const error = new Error(`Daily Instagram publishing limit reached (${used}/${limit}) for ${dateKey} ${timeZone}; remaining queued jobs are held until the next local day.`);
    error.code = 'DAILY_PUBLISH_LIMIT_REACHED';
    error.dateKey = dateKey;
    error.limit = limit;
    error.used = used;
    throw error;
  }
  const entry = {
    id: randomUUID(),
    dateKey,
    timeZone,
    attemptedAt: new Date(now).toISOString(),
    source: String(source || 'instagram-upload').slice(0, 80)
  };
  ledger.entries.push(entry);
  writeLedger(file, ledger);
  return { dateKey, timeZone, limit, used: used + 1, remaining: Math.max(0, limit - used - 1), entry };
}
