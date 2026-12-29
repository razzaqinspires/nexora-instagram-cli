/**
 * Saved Reels checks are gated by a completed/due hashtag scan. The cooldown
 * is a minimum delay, not an independent polling schedule.
 */
export function shouldRunSavedReelsAfterHashtagScan({
  watchEnabled = false,
  hashtagScanDue = false,
  now = Date.now(),
  nextAllowedAt = 0
} = {}) {
  if (typeof watchEnabled !== 'boolean' || typeof hashtagScanDue !== 'boolean') {
    throw new TypeError('watchEnabled and hashtagScanDue must be booleans.');
  }
  if (!Number.isFinite(now) || !Number.isFinite(nextAllowedAt)) {
    throw new TypeError('now and nextAllowedAt must be finite numbers.');
  }
  return watchEnabled && hashtagScanDue && now >= nextAllowedAt;
}

/**
 * Saved Reels watcher has its own polling cadence and must not depend on a
 * successful or due hashtag scan. This lets saved items be observed even when
 * public hashtag fallback is unavailable.
 */
export function shouldRunSavedReelsWatcher({
  watchEnabled = false,
  now = Date.now(),
  nextAllowedAt = 0
} = {}) {
  if (typeof watchEnabled !== 'boolean') {
    throw new TypeError('watchEnabled must be a boolean.');
  }
  if (!Number.isFinite(now) || !Number.isFinite(nextAllowedAt)) {
    throw new TypeError('now and nextAllowedAt must be finite numbers.');
  }
  return watchEnabled && now >= nextAllowedAt;
}

export function getDiscoveryQueueStatus({ dryRun = false } = {}) {
  return dryRun ? 'pending_approval' : 'queued';
}

/**
 * Run one Autopilot iteration.
 * Dry-run still performs the discovery/preparation callback, but never calls
 * the publication worker. Live mode publishes due work before discovery and
 * once again afterward so an active slot can be processed promptly.
 */
export async function runAutopilotIteration({
  dryRun = false,
  publishDueJobs,
  discover = null
} = {}) {
  if (typeof publishDueJobs !== 'function') {
    throw new TypeError('publishDueJobs must be a function.');
  }
  if (discover !== null && typeof discover !== 'function') {
    throw new TypeError('discover must be a function or null.');
  }

  const initialPublication = !dryRun ? await publishDueJobs({ phase: 'before-discovery' }) : null;
  if (initialPublication?.accountSafetyStop === true) {
    return {
      dryRun,
      publicationSkipped: dryRun,
      accountSafetyStop: true,
      discovered: null
    };
  }

  const discovered = discover ? await discover({ dryRun }) : null;
  if (discovered?.accountSafetyStop === true) {
    return {
      dryRun,
      publicationSkipped: dryRun,
      accountSafetyStop: true,
      discovered
    };
  }

  const finalPublication = !dryRun && discover ? await publishDueJobs({ phase: 'after-discovery' }) : null;
  return {
    dryRun,
    publicationSkipped: dryRun,
    accountSafetyStop: finalPublication?.accountSafetyStop === true,
    discovered
  };
}
