import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_ACCOUNT_SAFETY_PAUSE_MS,
  classifyInstagramAccountSafetyError,
  getAccountSafetyPauseUntil,
  isGlobalInstagramSafetyFailure,
  runIndependentInstagramSource,
  createAccountSafetyState,
  loadAccountSafetyState,
  saveAccountSafetyState,
  validateAccountSafetyState
} from '../src/instagram-account-safety.js';

test('hashtag endpoint and implementation errors remain source-local', () => {
  const errors = [
    new Error('Installed instagrapi does not provide fbsearch_reels_v2.'),
    new Error('Instagram Reels SERP response is missing reels_serp_modules.'),
    new Error('HTTP 500 Internal Server Error'),
    Object.assign(new Error('temporary network timeout'), { code: 'ETIMEDOUT' }),
    new Error('Python provider returned invalid JSON for Instagram hashtag Reel search.')
  ];

  for (const error of errors) {
    const result = classifyInstagramAccountSafetyError(error);
    assert.equal(result.scope, 'source');
    assert.equal(result.category, 'operation_error');
    assert.equal(result.pauseMs, 0);
    assert.equal(isGlobalInstagramSafetyFailure(error), false);
  }
});

test('Instagram rate limit responses open the shared account safety pause', () => {
  const errors = [
    new Error('[RATE LIMIT] Instagram is throttling hashtag search. Safe details: HTTP 429 · PleaseWaitFewMinutes'),
    Object.assign(new Error('Too many requests'), { statusCode: 429 }),
    new Error('feedback_required')
  ];

  for (const error of errors) {
    const result = classifyInstagramAccountSafetyError(error);
    assert.equal(result.scope, 'account');
    assert.equal(result.category, 'rate_limit');
    assert.equal(result.pauseMs, DEFAULT_ACCOUNT_SAFETY_PAUSE_MS);
    assert.equal(isGlobalInstagramSafetyFailure(error), true);
  }
});

test('challenge, checkpoint, and login-required responses are shared account failures', () => {
  const cases = [
    ['[CHALLENGE] ChallengeRequired', 'challenge'],
    ['checkpoint_required', 'challenge'],
    ['Instagram checkpoint verification is required', 'challenge'],
    ['401 LoginRequired', 'authentication'],
    ['ClientSessionExpired', 'authentication'],
    ['user_has_logged_out', 'authentication'],
    ['login_required', 'authentication']
  ];

  for (const [message, category] of cases) {
    const result = classifyInstagramAccountSafetyError(new Error(message));
    assert.equal(result.scope, 'account');
    assert.equal(result.category, category);
    assert.equal(isGlobalInstagramSafetyFailure(new Error(message)), true);
  }
});

test('session lock integrity errors pause both authenticated discovery sources', () => {
  const error = Object.assign(
    new Error('Python worker exited, but lock-owner metadata could not be updated safely.'),
    { code: 'IG_SESSION_LOCK_METADATA_ERROR' }
  );
  const result = classifyInstagramAccountSafetyError(error);

  assert.equal(result.scope, 'session');
  assert.equal(result.category, 'session_integrity');
  assert.equal(isGlobalInstagramSafetyFailure(error), true);
});

test('global safety pause only extends the existing pause window', () => {
  const classification = classifyInstagramAccountSafetyError(new Error('HTTP 429 rate limit'));

  assert.equal(
    getAccountSafetyPauseUntil(classification, 1000, 2000),
    1000 + DEFAULT_ACCOUNT_SAFETY_PAUSE_MS
  );
  assert.equal(
    getAccountSafetyPauseUntil(classification, 1000, 1000 + 20 * 60 * 1000),
    1000 + 20 * 60 * 1000
  );
  assert.equal(getAccountSafetyPauseUntil(classifyInstagramAccountSafetyError(new Error('local parse error')), 1000, 2000), 2000);
  assert.throws(() => getAccountSafetyPauseUntil(classification, Number.NaN, 0), /finite numbers/);
});


test('a source-local hashtag failure does not block the independent Saved Reels operation', async () => {
  const calls = [];
  const hashtag = await runIndependentInstagramSource('hashtag', async () => {
    calls.push('hashtag');
    throw new Error('Installed instagrapi does not provide fbsearch_reels_v2.');
  });
  assert.equal(hashtag.status, 'source_error');

  const saved = await runIndependentInstagramSource('saved_reels', async () => {
    calls.push('saved_reels');
    return { results: [], status: 'empty' };
  });

  assert.deepEqual(calls, ['hashtag', 'saved_reels']);
  assert.equal(saved.status, 'ok');
  assert.deepEqual(saved.value, { results: [], status: 'empty' });
});

test('an account-wide failure blocks the second source and notifies the global safety guard', async () => {
  const calls = [];
  const safetyEvents = [];
  const hashtag = await runIndependentInstagramSource('hashtag', async () => {
    calls.push('hashtag');
    throw new Error('[RATE LIMIT] HTTP 429 PleaseWaitFewMinutes');
  }, {
    onAccountSafetyStop: (safety, source) => safetyEvents.push({ category: safety.category, source })
  });

  let savedWasCalled = false;
  if (hashtag.status !== 'account_safety_stop') {
    await runIndependentInstagramSource('saved_reels', async () => {
      savedWasCalled = true;
    });
  }

  assert.deepEqual(calls, ['hashtag']);
  assert.equal(savedWasCalled, false);
  assert.deepEqual(safetyEvents, [{ category: 'rate_limit', source: 'hashtag' }]);
});

test('Saved Reels local failure does not rewrite the completed hashtag result', async () => {
  const hashtag = await runIndependentInstagramSource('hashtag', async () => ({ hashtags: ['#robotics'] }));
  const saved = await runIndependentInstagramSource('saved_reels', async () => {
    throw new Error('saved collection endpoint response could not be parsed');
  });

  assert.equal(hashtag.status, 'ok');
  assert.equal(saved.status, 'source_error');
  assert.equal(hashtag.value.hashtags[0], '#robotics');
});


test('global account pause state is atomically saved and survives process restart', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-account-safety-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'instagram-account-safety.json');
  const initial = createAccountSafetyState();
  assert.deepEqual(loadAccountSafetyState(file), initial);

  const saved = saveAccountSafetyState(file, {
    schemaVersion: 1,
    pausedUntil: 1766800000000,
    source: 'hashtag',
    category: 'rate_limit',
    triggeredAt: '2026-12-26T08:00:00.000Z'
  });
  assert.deepEqual(loadAccountSafetyState(file), saved);
  assert.equal(fs.statSync(file).isFile(), true);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(directory), ['instagram-account-safety.json']);
});

test('corrupt or unsafe global account pause state fails closed without deletion', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-account-safety-invalid-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'instagram-account-safety.json');
  fs.writeFileSync(file, '{"schemaVersion":99}');
  assert.throws(() => loadAccountSafetyState(file), /state is invalid/i);
  assert.equal(fs.existsSync(file), true, 'invalid user state must be preserved for inspection');

  const target = path.join(directory, 'target.json');
  fs.writeFileSync(target, JSON.stringify(createAccountSafetyState()));
  const link = path.join(directory, 'safety-link.json');
  fs.symlinkSync(target, link);
  assert.throws(() => loadAccountSafetyState(link), /regular file/i);
  assert.throws(() => saveAccountSafetyState(link, createAccountSafetyState()), /regular file/i);
  assert.equal(fs.existsSync(target), true, 'symlink target must not be changed');
});

test('account pause validation rejects unsupported categories and unsafe timestamps', () => {
  assert.throws(() => validateAccountSafetyState({
    schemaVersion: 1,
    pausedUntil: 10,
    source: 'hashtag',
    category: 'unknown',
    triggeredAt: null
  }), /state is invalid/i);
  assert.throws(() => validateAccountSafetyState({
    schemaVersion: 1,
    pausedUntil: Number.NaN,
    source: 'saved_reels',
    category: 'challenge',
    triggeredAt: null
  }), /state is invalid/i);
});
