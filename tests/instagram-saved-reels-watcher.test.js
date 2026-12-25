import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSavedReelsWatchState,
  getSavedReelsWatchDelayMs,
  runSavedReelsWatchCycle,
  validateSavedReelsWatchState
} from '../src/instagram-saved-reels-watcher.js';

function reel(code, overrides = {}) {
  return {
    url: `https://www.instagram.com/reel/${code}/`,
    isVideo: true,
    timestamp: 1766500000,
    title: `Reel ${code}`,
    ...overrides
  };
}

function snapshot(results, authenticatedAs = 'xarvionex') {
  return { authenticatedAs, results };
}

test('first Saved Reels watch cycle establishes a baseline without treating existing saves as new', async () => {
  let processCalls = 0;
  const result = await runSavedReelsWatchCycle({
    state: createSavedReelsWatchState(),
    snapshot: snapshot([reel('BASE001'), reel('BASE002')]),
    now: '2026-12-25T00:00:00.000Z',
    processItems: async () => { processCalls += 1; }
  });

  assert.equal(result.baseline, true);
  assert.equal(result.detectedCount, 0);
  assert.equal(processCalls, 0);
  assert.deepEqual(result.state.observedUrls, [
    'https://www.instagram.com/reel/BASE001/',
    'https://www.instagram.com/reel/BASE002/'
  ]);
});

test('newly saved Reel is processed once and then deduplicated', async () => {
  const state = {
    schemaVersion: 1,
    accountUsername: 'xarvionex',
    initializedAt: '2026-12-25T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
    observedUrls: ['https://www.instagram.com/reel/BASE001/']
  };
  const calls = [];
  const first = await runSavedReelsWatchCycle({
    state,
    snapshot: snapshot([reel('NEW0001'), reel('BASE001')]),
    now: '2026-12-25T00:01:00.000Z',
    processItems: async items => calls.push(items.map(item => item.url))
  });
  const second = await runSavedReelsWatchCycle({
    state: first.state,
    snapshot: snapshot([reel('NEW0001'), reel('BASE001')]),
    now: '2026-12-25T00:02:00.000Z',
    processItems: async items => calls.push(items.map(item => item.url))
  });

  assert.equal(first.detectedCount, 1);
  assert.equal(first.processedCount, 1);
  assert.equal(second.detectedCount, 0);
  assert.equal(calls.length, 1);
});

test('watcher defers excess new saves to later polls without losing them', async () => {
  const state = {
    schemaVersion: 1,
    accountUsername: 'xarvionex',
    initializedAt: '2026-12-25T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
    observedUrls: []
  };
  const items = [reel('NEW0001'), reel('NEW0002'), reel('NEW0003'), reel('NEW0004')];
  const first = await runSavedReelsWatchCycle({
    state,
    snapshot: snapshot(items),
    maxPerCycle: 3,
    now: '2026-12-25T00:01:00.000Z'
  });
  const second = await runSavedReelsWatchCycle({
    state: first.state,
    snapshot: snapshot(items),
    maxPerCycle: 3,
    now: '2026-12-25T00:02:00.000Z'
  });

  assert.equal(first.detectedCount, 4);
  assert.equal(first.processedCount, 3);
  assert.equal(first.deferredCount, 1);
  assert.equal(second.detectedCount, 1);
  assert.equal(second.processedCount, 1);
  assert.equal(second.state.observedUrls.length, 4);
});

test('watcher ignores malformed URLs, non-video media, missing timestamps, and duplicates', async () => {
  const state = {
    schemaVersion: 1,
    accountUsername: 'xarvionex',
    initializedAt: '2026-12-25T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
    observedUrls: []
  };
  let processed = [];
  const result = await runSavedReelsWatchCycle({
    state,
    snapshot: snapshot([
      reel('NEW0001'),
      reel('NEW0001'),
      reel('NOTVIDEO', { isVideo: false }),
      reel('NOTIME', { timestamp: 0 }),
      reel('BADURL', { url: 'https://example.com/reel/BADURL/' })
    ]),
    processItems: async items => { processed = items; }
  });

  assert.equal(result.detectedCount, 1);
  assert.equal(processed.length, 1);
});

test('account change reseeds baseline rather than processing the other account saved list', async () => {
  const state = {
    schemaVersion: 1,
    accountUsername: 'old_account',
    initializedAt: '2026-12-25T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
    observedUrls: ['https://www.instagram.com/reel/OLD0001/']
  };
  let called = false;
  const result = await runSavedReelsWatchCycle({
    state,
    snapshot: snapshot([reel('NEW0001')], 'new_account'),
    processItems: async () => { called = true; }
  });

  assert.equal(result.baseline, true);
  assert.equal(result.accountChanged, true);
  assert.equal(called, false);
  assert.deepEqual(result.state.observedUrls, ['https://www.instagram.com/reel/NEW0001/']);
});

test('watch state validation rejects tampered or unsupported state', () => {
  assert.throws(() => validateSavedReelsWatchState({
    schemaVersion: 9,
    accountUsername: 'xarvionex',
    initializedAt: null,
    updatedAt: null,
    observedUrls: []
  }), /state is invalid/i);
  assert.throws(() => validateSavedReelsWatchState({
    schemaVersion: 1,
    accountUsername: 'xarvionex',
    initializedAt: null,
    updatedAt: null,
    observedUrls: ['https://example.com/reel/NOPE/']
  }), /invalid or duplicate Reel URL/i);
});

test('failed processing does not acknowledge the new Reel', async () => {
  const state = {
    schemaVersion: 1,
    accountUsername: 'xarvionex',
    initializedAt: '2026-12-25T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
    observedUrls: []
  };

  await assert.rejects(runSavedReelsWatchCycle({
    state,
    snapshot: snapshot([reel('NEW0001')]),
    processItems: async () => { throw new Error('simulated processing failure'); }
  }), /simulated processing failure/);

  assert.deepEqual(state.observedUrls, []);
});

test('watcher backs off for rate limits and authentication challenges', () => {
  assert.equal(getSavedReelsWatchDelayMs(new Error('HTTP 429 rate limit'), 60), 15 * 60 * 1000);
  assert.equal(getSavedReelsWatchDelayMs(new Error('challenge_required'), 60), 15 * 60 * 1000);
  assert.equal(getSavedReelsWatchDelayMs(new Error('temporary network timeout'), 60), 60 * 1000);
  assert.equal(getSavedReelsWatchDelayMs(new Error('rate limit'), 900), 900 * 1000);
  assert.throws(() => getSavedReelsWatchDelayMs(null, 10), /between 30 and 900/i);
});
