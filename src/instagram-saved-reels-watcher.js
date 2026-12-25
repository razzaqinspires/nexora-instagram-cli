const MAX_TRACKED_URLS = 5000;
const RATE_LIMIT_BACKOFF_MS = 15 * 60 * 1000;
const REEL_URL_PATTERN = /^https:\/\/(?:www\.)?instagram\.com\/reel\/([A-Za-z0-9_-]{1,64})\/?$/i;

function canonicalReelUrl(value) {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(REEL_URL_PATTERN);
  return match ? `https://www.instagram.com/reel/${match[1]}/` : null;
}

export function getSavedReelsWatchDelayMs(error, intervalSeconds = 60) {
  if (!Number.isInteger(intervalSeconds) || intervalSeconds < 30 || intervalSeconds > 900) {
    throw new RangeError('intervalSeconds must be an integer between 30 and 900.');
  }
  const message = String(error?.message || error || '');
  const backoff = /rate.?limit|too many requests|challenge|checkpoint|feedback_required|login_required|\\b429\\b/i.test(message);
  return backoff ? Math.max(intervalSeconds * 1000, RATE_LIMIT_BACKOFF_MS) : intervalSeconds * 1000;
}

export function createSavedReelsWatchState() {
  return {
    schemaVersion: 1,
    accountUsername: '',
    initializedAt: null,
    updatedAt: null,
    observedUrls: []
  };
}

export function validateSavedReelsWatchState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || value.schemaVersion !== 1
    || typeof value.accountUsername !== 'string'
    || value.accountUsername.length > 30
    || !(value.initializedAt === null || (typeof value.initializedAt === 'string' && Number.isFinite(Date.parse(value.initializedAt))))
    || !(value.updatedAt === null || (typeof value.updatedAt === 'string' && Number.isFinite(Date.parse(value.updatedAt))))
    || !Array.isArray(value.observedUrls)
    || value.observedUrls.length > MAX_TRACKED_URLS) {
    throw new Error('Saved Reels watcher state is invalid. The state file was not modified.');
  }

  const normalized = [];
  const seen = new Set();
  for (const rawUrl of value.observedUrls) {
    const url = canonicalReelUrl(rawUrl);
    if (!url || seen.has(url)) {
      throw new Error('Saved Reels watcher state contains an invalid or duplicate Reel URL. The state file was not modified.');
    }
    seen.add(url);
    normalized.push(url);
  }

  return {
    schemaVersion: 1,
    accountUsername: value.accountUsername.trim().toLowerCase(),
    initializedAt: value.initializedAt,
    updatedAt: value.updatedAt,
    observedUrls: normalized
  };
}

/**
 * Compare a fresh Saved Reels snapshot with the persisted watcher state.
 * The first snapshot is a baseline, not a burst of notifications for old saves.
 * Newly detected items are acknowledged only after processItems completes.
 */
export async function runSavedReelsWatchCycle({
  state = createSavedReelsWatchState(),
  snapshot,
  maxPerCycle = 3,
  now = new Date().toISOString(),
  processItems = async () => {}
} = {}) {
  const currentState = validateSavedReelsWatchState(state);
  if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.results)) {
    throw new Error('Saved Reels watcher received an invalid Instagram snapshot.');
  }
  if (!Number.isInteger(maxPerCycle) || maxPerCycle < 1 || maxPerCycle > 50) {
    throw new RangeError('maxPerCycle must be an integer between 1 and 50.');
  }
  if (typeof processItems !== 'function') {
    throw new TypeError('processItems must be a function.');
  }
  if (typeof now !== 'string' || !Number.isFinite(Date.parse(now))) {
    throw new TypeError('now must be a valid ISO date string.');
  }

  const accountUsername = String(snapshot.authenticatedAs || '').trim().toLowerCase().slice(0, 30);
  const accountChanged = Boolean(
    currentState.initializedAt
    && currentState.accountUsername
    && accountUsername
    && currentState.accountUsername !== accountUsername
  );

  const validItems = [];
  const snapshotUrls = new Set();
  for (const item of snapshot.results) {
    const url = canonicalReelUrl(item?.url);
    const timestamp = Number(item?.timestamp);
    if (!url || item?.isVideo !== true || !Number.isFinite(timestamp) || timestamp <= 0 || snapshotUrls.has(url)) continue;
    snapshotUrls.add(url);
    validItems.push({ ...item, url });
  }

  if (!currentState.initializedAt || accountChanged) {
    const baseline = [...snapshotUrls];
    const nextState = {
      schemaVersion: 1,
      accountUsername,
      initializedAt: now,
      updatedAt: now,
      observedUrls: baseline.slice(-MAX_TRACKED_URLS)
    };
    return {
      state: nextState,
      baseline: true,
      accountChanged,
      detectedCount: 0,
      processedCount: 0,
      deferredCount: 0,
      processedItems: []
    };
  }

  const observed = new Set(currentState.observedUrls);
  const newlySaved = validItems.filter(item => !observed.has(item.url));
  const selected = newlySaved.slice(0, maxPerCycle);

  if (selected.length) await processItems(selected);

  const observedUrls = [...currentState.observedUrls];
  for (const item of selected) {
    if (!observed.has(item.url)) {
      observed.add(item.url);
      observedUrls.push(item.url);
    }
  }

  return {
    state: {
      ...currentState,
      accountUsername: accountUsername || currentState.accountUsername,
      updatedAt: now,
      observedUrls: observedUrls.slice(-MAX_TRACKED_URLS)
    },
    baseline: false,
    accountChanged: false,
    detectedCount: newlySaved.length,
    processedCount: selected.length,
    deferredCount: Math.max(0, newlySaved.length - selected.length),
    processedItems: selected
  };
}
