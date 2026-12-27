import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ACCOUNT_SAFETY_PAUSE_MS,
  classifyInstagramAccountSafetyError,
  getAccountSafetyPauseUntil,
  isGlobalInstagramSafetyFailure,
  runIndependentInstagramSource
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
    ['401 LoginRequired', 'authentication'],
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
