import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const DEFAULT_ACCOUNT_SAFETY_PAUSE_MS = 15 * 60 * 1000;

function collectErrorSignals(error) {
  const values = [];
  const seen = new Set();
  let current = error;

  for (let depth = 0; current && depth < 5 && !seen.has(current); depth += 1) {
    if (typeof current === 'string') {
      values.push(current);
      break;
    }
    if (typeof current !== 'object') break;
    seen.add(current);

    for (const value of [
      current.name,
      current.code,
      current.message,
      current.status,
      current.statusCode,
      current.status_code,
      current.response?.status,
      current.response?.statusCode
    ]) {
      if (value !== undefined && value !== null) values.push(String(value));
    }
    current = current.cause;
  }

  return values.join(' ').slice(0, 6000);
}

/**
 * Classify errors from authenticated Instagram source operations.
 *
 * Unknown endpoint/implementation errors are source-local by default so an
 * independent discovery source can still run. Only explicit account/session
 * safety signals open the shared circuit breaker.
 */
export function classifyInstagramAccountSafetyError(error) {
  const signals = collectErrorSignals(error);

  if (/IG_SESSION_LOCK_(?:METADATA_ERROR|TIMEOUT)|Instagram session lock|lock ownership changed|lock-owner metadata/i.test(signals)) {
    return Object.freeze({
      scope: 'session',
      category: 'session_integrity',
      pauseMs: DEFAULT_ACCOUNT_SAFETY_PAUSE_MS,
      reason: 'Instagram session lock/integrity failure'
    });
  }

  if (/\[RATE LIMIT\]|\b429\b|too many requests|rate.?limit|throttl(?:e|ed|ing)|please wait a few minutes|feedback_required|RateLimitError|ClientThrottledError|PleaseWaitFewMinutes/i.test(signals)) {
    return Object.freeze({
      scope: 'account',
      category: 'rate_limit',
      pauseMs: DEFAULT_ACCOUNT_SAFETY_PAUSE_MS,
      reason: 'Instagram rate limit or throttling signal'
    });
  }

  if (/\[CHALLENGE\]|challenge_required|checkpoint_required|ChallengeRequired|ChallengeError|ChallengeRedirection|TwoFactorRequired|consent_required|checkpoint|challenge|verification required/i.test(signals)) {
    return Object.freeze({
      scope: 'account',
      category: 'challenge',
      pauseMs: DEFAULT_ACCOUNT_SAFETY_PAUSE_MS,
      reason: 'Instagram challenge/checkpoint signal'
    });
  }

  if (/\b401\b|login_required|ClientLoginRequired|ClientSessionExpired|SessionExpired|LoginRequired|user_has_logged_out|logout_required|not logged in|not authenticated|session[_ ](?:is[_ ])?(?:invalid|expired)|authentication required|please log in|please login/i.test(signals)) {
    return Object.freeze({
      scope: 'account',
      category: 'authentication',
      pauseMs: DEFAULT_ACCOUNT_SAFETY_PAUSE_MS,
      reason: 'Instagram authentication/session signal'
    });
  }

  return Object.freeze({
    scope: 'source',
    category: 'operation_error',
    pauseMs: 0,
    reason: 'source-specific operation failure'
  });
}


/**
 * Run one authenticated Instagram source independently.
 * Source-local failures are returned to the caller without blocking another
 * source. Account-wide or shared-session failures invoke the safety callback.
 */
export async function runIndependentInstagramSource(source, operation, {
  onAccountSafetyStop = null
} = {}) {
  if (typeof source !== 'string' || !source.trim()) {
    throw new TypeError('source must be a non-empty string.');
  }
  if (typeof operation !== 'function') {
    throw new TypeError('operation must be a function.');
  }
  if (onAccountSafetyStop !== null && typeof onAccountSafetyStop !== 'function') {
    throw new TypeError('onAccountSafetyStop must be a function or null.');
  }

  try {
    return {
      status: 'ok',
      source,
      value: await operation()
    };
  } catch (error) {
    const safety = classifyInstagramAccountSafetyError(error);
    if (safety.scope !== 'source') {
      try {
        onAccountSafetyStop?.(safety, source);
      } catch {
        // Safety classification must remain authoritative if a logger/callback fails.
      }
      return { status: 'account_safety_stop', source, safety };
    }
    return { status: 'source_error', source, safety, error };
  }
}

export function isGlobalInstagramSafetyFailure(error) {
  return classifyInstagramAccountSafetyError(error).scope !== 'source';
}

export function getAccountSafetyPauseUntil(classification, now = Date.now(), currentUntil = 0) {
  if (!classification || !Number.isFinite(classification.pauseMs) || classification.pauseMs <= 0) {
    return currentUntil;
  }
  if (!Number.isFinite(now) || !Number.isFinite(currentUntil)) {
    throw new TypeError('Safety pause timestamps must be finite numbers.');
  }
  return Math.max(currentUntil, now + classification.pauseMs);
}


const ACCOUNT_SAFETY_STATE_SCHEMA = 1;
const ACCOUNT_SAFETY_CATEGORIES = new Set([
  'rate_limit',
  'challenge',
  'authentication',
  'session_integrity'
]);

export function createAccountSafetyState() {
  return {
    schemaVersion: ACCOUNT_SAFETY_STATE_SCHEMA,
    pausedUntil: 0,
    source: '',
    category: '',
    triggeredAt: null
  };
}

export function validateAccountSafetyState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || value.schemaVersion !== ACCOUNT_SAFETY_STATE_SCHEMA
    || !Number.isFinite(value.pausedUntil) || value.pausedUntil < 0
    || typeof value.source !== 'string' || value.source.length > 40
    || typeof value.category !== 'string'
    || !(value.category === '' || ACCOUNT_SAFETY_CATEGORIES.has(value.category))
    || !(value.triggeredAt === null || (typeof value.triggeredAt === 'string' && Number.isFinite(Date.parse(value.triggeredAt))))) {
    throw new Error('Global Instagram account safety state is invalid. Autopilot is blocked until the state file is inspected.');
  }

  return {
    schemaVersion: ACCOUNT_SAFETY_STATE_SCHEMA,
    pausedUntil: value.pausedUntil,
    source: value.source,
    category: value.category,
    triggeredAt: value.triggeredAt
  };
}

export function loadAccountSafetyState(filePath) {
  const resolved = path.resolve(filePath);
  let stat;
  try {
    stat = fs.lstatSync(resolved);
  } catch (error) {
    if (error?.code === 'ENOENT') return createAccountSafetyState();
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8192) {
    throw new Error('Global Instagram account safety state must be a regular file under 8 KB. Autopilot is blocked.');
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  } catch {
    throw new Error('Global Instagram account safety state is unreadable. Autopilot is blocked; do not delete the file without inspection.');
  }
  return validateAccountSafetyState(parsed);
}

export function saveAccountSafetyState(filePath, state) {
  const resolved = path.resolve(filePath);
  const validated = validateAccountSafetyState(state);
  try {
    const existing = fs.lstatSync(resolved);
    if (!existing.isFile() || existing.isSymbolicLink()) {
      throw new Error('Global Instagram account safety state must be a regular file, not a symlink or special file.');
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const directory = path.dirname(resolved);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(directory, '.' + path.basename(resolved) + '.tmp-' + process.pid + '-' + randomUUID());
  let descriptor;

  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(descriptor, JSON.stringify(validated, null, 2) + '\n');
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporary, resolved);
    try { fs.chmodSync(resolved, 0o600); } catch { /* Best-effort permission hardening. */ }
    let directoryDescriptor;
    try {
      directoryDescriptor = fs.openSync(directory, 'r');
      fs.fsyncSync(directoryDescriptor);
    } catch {
      // Directory fsync is unavailable on some supported filesystems.
    } finally {
      if (directoryDescriptor !== undefined) {
        try { fs.closeSync(directoryDescriptor); } catch { /* Ignore close errors after the atomic rename. */ }
      }
    }
    return validated;
  } catch (error) {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch { /* Keep the original write error. */ }
    }
    try { fs.rmSync(temporary, { force: true }); } catch { /* Only remove the temporary file created above. */ }
    throw error;
  }
}

export { DEFAULT_ACCOUNT_SAFETY_PAUSE_MS };
