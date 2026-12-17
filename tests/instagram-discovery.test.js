import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHashtags, isInstagramReelUrl, rankVideoCandidates } from '../src/instagram-discovery.js';

test('normalizes locked hashtags and removes duplicates', () => {
  assert.deepEqual(normalizeHashtags('[#Machine #robotic #AI #machine]'), ['#machine', '#robotic', '#ai']);
});

test('accepts Instagram Reel URLs only, not photo posts', () => {
  assert.equal(isInstagramReelUrl('https://www.instagram.com/reel/ABC123/'), true);
  assert.equal(isInstagramReelUrl('https://www.instagram.com/p/ABC123/'), false);
  assert.equal(isInstagramReelUrl('https://example.com/reel/ABC123/'), false);
});

test('filters photos and stale videos and ranks fresh high-velocity videos first', () => {
  const now = Date.UTC(2026, 11, 4) / 1000;
  const ranked = rankVideoCandidates([
    { url: 'old', isVideo: true, timestamp: now - 40 * 86400, viewCount: 1000000 },
    { url: 'photo', isVideo: false, timestamp: now - 3600 },
    { url: 'new', isVideo: true, timestamp: now - 3600, viewCount: 100000, likeCount: 12000, commentCount: 900 },
    { url: 'newer', isVideo: true, timestamp: now - 1800, viewCount: 200, likeCount: 20 }
  ], { now: now * 1000, maxAgeDays: 30 });
  assert.deepEqual(ranked.map(item => item.url), ['new', 'newer']);
  assert.ok(ranked[0].trendScore > 0);
});


test('Saved Reels can be ranked regardless of the standard discovery age window', () => {
  const now = Date.UTC(2026, 11, 17) / 1000;
  const saved = {
    url: 'https://www.instagram.com/reel/SavedOlderFixture01/',
    isVideo: true,
    timestamp: now - 300 * 86400,
    viewCount: 10000
  };
  assert.deepEqual(rankVideoCandidates([saved], { now: now * 1000, maxAgeDays: 30 }), []);
  assert.equal(rankVideoCandidates([saved], { now: now * 1000, includeOlder: true }).length, 1);
});
