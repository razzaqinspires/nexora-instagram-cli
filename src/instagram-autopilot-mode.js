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

  if (!dryRun) await publishDueJobs();
  const discovered = discover ? await discover({ dryRun }) : null;
  if (!dryRun && discover) await publishDueJobs();

  return {
    dryRun,
    publicationSkipped: dryRun,
    discovered
  };
}
