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

  if (/\[CHALLENGE\]|challenge_required|checkpoint_required|ChallengeRequired|ChallengeError|ChallengeRedirection|TwoFactorRequired|checkpoint required|verification required/i.test(signals)) {
    return Object.freeze({
      scope: 'account',
      category: 'challenge',
      pauseMs: DEFAULT_ACCOUNT_SAFETY_PAUSE_MS,
      reason: 'Instagram challenge/checkpoint signal'
    });
  }

  if (/\b401\b|login_required|ClientLoginRequired|LoginRequired|not logged in|session (?:is )?(?:invalid|expired)|authentication required|please log in|please login/i.test(signals)) {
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

export { DEFAULT_ACCOUNT_SAFETY_PAUSE_MS };
