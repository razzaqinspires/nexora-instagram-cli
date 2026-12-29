import test from 'node:test';
import assert from 'node:assert/strict';
import { getDiscoveryQueueStatus, runAutopilotIteration, shouldRunSavedReelsAfterHashtagScan, shouldRunSavedReelsWatcher } from '../src/instagram-autopilot-mode.js';

test('dry-run discovers and prepares but never invokes publication worker', async () => {
  let publishCalls = 0;
  let discoveryOptions;
  const result = await runAutopilotIteration({
    dryRun: true,
    publishDueJobs: async () => { publishCalls += 1; },
    discover: async options => {
      discoveryOptions = options;
      return 2;
    }
  });

  assert.equal(publishCalls, 0);
  assert.deepEqual(discoveryOptions, { dryRun: true });
  assert.equal(result.dryRun, true);
  assert.equal(result.publicationSkipped, true);
  assert.equal(result.discovered, 2);
  assert.equal(getDiscoveryQueueStatus({ dryRun: true }), 'pending_approval');
});

test('Saved Reels watcher runs independently of hashtag scan timing and outcome', () => {
  assert.equal(shouldRunSavedReelsWatcher({
    watchEnabled: true,
    now: 60_000,
    nextAllowedAt: 30_000
  }), true);
  assert.equal(shouldRunSavedReelsWatcher({
    watchEnabled: true,
    now: 20_000,
    nextAllowedAt: 30_000
  }), false);
  assert.equal(shouldRunSavedReelsWatcher({
    watchEnabled: false,
    now: 60_000,
    nextAllowedAt: 30_000
  }), false);
  assert.throws(() => shouldRunSavedReelsWatcher({
    watchEnabled: 'yes',
    now: 1,
    nextAllowedAt: 0
  }), /boolean/);
});

test('live iteration publishes due work before and after discovery', async () => {
  const sequence = [];
  const result = await runAutopilotIteration({
    dryRun: false,
    publishDueJobs: async () => { sequence.push('publish'); },
    discover: async ({ dryRun }) => {
      sequence.push(dryRun ? 'dry-discovery' : 'live-discovery');
      return 1;
    }
  });

  assert.deepEqual(sequence, ['publish', 'live-discovery', 'publish']);
  assert.equal(result.publicationSkipped, false);
  assert.equal(getDiscoveryQueueStatus({ dryRun: false }), 'queued');
});

test('queue-only iteration checks publication once and does not scan', async () => {
  let publishCalls = 0;
  const result = await runAutopilotIteration({
    dryRun: false,
    publishDueJobs: async () => { publishCalls += 1; },
    discover: null
  });

  assert.equal(publishCalls, 1);
  assert.equal(result.discovered, null);
});

test('dry-run queue-only iteration leaves publication and discovery untouched', async () => {
  let publishCalls = 0;
  const result = await runAutopilotIteration({
    dryRun: true,
    publishDueJobs: async () => { publishCalls += 1; },
    discover: null
  });

  assert.equal(publishCalls, 0);
  assert.equal(result.publicationSkipped, true);
  assert.equal(result.discovered, null);
});


test('Saved Reels watcher runs only after a due hashtag scan and its cooldown', () => {
  assert.equal(shouldRunSavedReelsAfterHashtagScan({
    watchEnabled: true, hashtagScanDue: true, now: 1000, nextAllowedAt: 900
  }), true);
  assert.equal(shouldRunSavedReelsAfterHashtagScan({
    watchEnabled: true, hashtagScanDue: false, now: 1000, nextAllowedAt: 0
  }), false);
  assert.equal(shouldRunSavedReelsAfterHashtagScan({
    watchEnabled: false, hashtagScanDue: true, now: 1000, nextAllowedAt: 0
  }), false);
  assert.equal(shouldRunSavedReelsAfterHashtagScan({
    watchEnabled: true, hashtagScanDue: true, now: 800, nextAllowedAt: 900
  }), false);
  assert.throws(() => shouldRunSavedReelsAfterHashtagScan({
    watchEnabled: 'yes', hashtagScanDue: true
  }), /booleans/);
});


test('live iteration skips its post-discovery publisher when a shared account safety stop is returned', async () => {
  const sequence = [];
  const result = await runAutopilotIteration({
    dryRun: false,
    publishDueJobs: async () => { sequence.push('publish'); },
    discover: async () => {
      sequence.push('hashtag-scan');
      return {
        accountSafetyStop: true,
        safety: { scope: 'account', category: 'rate_limit' }
      };
    }
  });

  assert.deepEqual(sequence, ['publish', 'hashtag-scan']);
  assert.equal(result.accountSafetyStop, true);
  assert.equal(result.discovered.accountSafetyStop, true);
});


test('publisher account safety stop prevents discovery from starting in the same iteration', async () => {
  const sequence = [];
  const result = await runAutopilotIteration({
    dryRun: false,
    publishDueJobs: async () => {
      sequence.push('publish');
      return { accountSafetyStop: true, source: 'publisher' };
    },
    discover: async () => {
      sequence.push('discovery');
      return 1;
    }
  });

  assert.deepEqual(sequence, ['publish']);
  assert.equal(result.accountSafetyStop, true);
  assert.equal(result.discovered, null);
});

test('publisher account safety stop after discovery is returned to the scheduler', async () => {
  const sequence = [];
  let publishCalls = 0;
  const result = await runAutopilotIteration({
    dryRun: false,
    publishDueJobs: async () => {
      sequence.push('publish');
      publishCalls += 1;
      return publishCalls === 2
        ? { accountSafetyStop: true, source: 'publisher' }
        : { accountSafetyStop: false };
    },
    discover: async () => {
      sequence.push('discovery');
      return 2;
    }
  });

  assert.deepEqual(sequence, ['publish', 'discovery', 'publish']);
  assert.equal(result.accountSafetyStop, true);
  assert.equal(result.discovered, 2);
});


test('continuous live iteration identifies its pre-discovery backlog phase and keeps post-discovery publication separate', async () => {
  const phases = [];
  const result = await runAutopilotIteration({
    dryRun: false,
    publishDueJobs: async ({ phase }) => {
      phases.push(phase);
      return { accountSafetyStop: false };
    },
    discover: async () => 'discovered'
  });

  assert.deepEqual(phases, ['before-discovery', 'after-discovery']);
  assert.equal(result.discovered, 'discovered');
  assert.equal(result.accountSafetyStop, false);
});
