import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldUsePublicHashtagFallback } from '../src/instagram-discovery-fallback.js';

test('falls back when authenticated hashtag group is missing', () => {
  assert.equal(shouldUsePublicHashtagFallback(undefined, []), true);
});

test('falls back for explicit empty and filtered results', () => {
  assert.equal(shouldUsePublicHashtagFallback({ status: 'empty' }, []), true);
  assert.equal(shouldUsePublicHashtagFallback({ status: 'filtered' }, []), true);
});

test('does not fall back when authenticated results contain Reels', () => {
  assert.equal(shouldUsePublicHashtagFallback({ status: 'ok' }, [{ url: 'https://www.instagram.com/reel/abc/' }]), false);
});

test('does not reinterpret non-empty statuses as an empty search', () => {
  assert.equal(shouldUsePublicHashtagFallback({ status: 'ok' }, []), false);
  assert.equal(shouldUsePublicHashtagFallback({ status: 'rate_limited' }, []), false);
  assert.equal(shouldUsePublicHashtagFallback({ status: 'challenge' }, []), false);
});
