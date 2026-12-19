import test from 'node:test';
import assert from 'node:assert/strict';
import { gateDiscoveryCandidates } from '../src/instagram-candidate-gate.js';

const now = Date.UTC(2026, 11, 17, 0, 0, 0);
const hashtags = ['#mechine', '#robotic', '#engine', '#ai', '#coding'];
const keywords = ['machine', 'mechine', 'machinery', 'mechanical', 'robot', 'robotic', 'robotics', 'engine', 'automotive', 'artificial intelligence', 'ai', 'coding', 'programming', 'software', 'developer', 'technology', 'teknologi', 'mesin', 'robotika', 'pemrograman'];

const approvedRecord = url => ({
  url,
  status: 'approved',
  evidence: 'creator-consent-reference-2026',
  approvedBy: 'fixture-owner-attestation',
  scopes: ['download', 'edit', 'watermark', 'repost'],
  expiresAt: '2099-01-01T00:00:00.000Z'
});

test('relevant candidates pass only with a valid per-Reel permission record', () => {
  const urls = {
    hashtag: 'https://www.instagram.com/reel/FixtureHashtag01/',
    savedNoPermission: 'https://www.instagram.com/reel/FixtureSavedNoPermission/',
    expired: 'https://www.instagram.com/reel/FixtureExpired/',
    incomplete: 'https://www.instagram.com/reel/FixtureIncomplete/',
    irrelevant: 'https://www.instagram.com/reel/FixtureIrrelevant/',
    uncertain: 'https://www.instagram.com/reel/FixtureUncertain/'
  };
  const candidates = [
    { url: urls.hashtag, source: 'hashtag', hashtag: '#robotic', title: 'A topic-free fixture', caption: '', timestamp: now / 1000, isVideo: true },
    { url: urls.savedNoPermission, source: 'saved_reels', title: 'Robotics project', caption: 'A robotics build fixture', timestamp: now / 1000, isVideo: true },
    { url: urls.expired, source: 'saved_reels', title: 'Coding demo', caption: 'Software coding fixture', timestamp: now / 1000, isVideo: true },
    { url: urls.incomplete, source: 'saved_reels', title: 'Engine restoration', caption: 'Automotive engine fixture', timestamp: now / 1000, isVideo: true },
    { url: urls.irrelevant, source: 'saved_reels', title: 'Weekend story', caption: 'Long distance relationship fixture #ldr', timestamp: now / 1000, isVideo: true },
    { url: urls.uncertain, source: 'saved_reels', title: 'Instagram Saved Reel', caption: '', timestamp: now / 1000, isVideo: true }
  ];
  const permissions = [
    approvedRecord(urls.hashtag),
    approvedRecord(urls.irrelevant),
    { ...approvedRecord(urls.expired), expiresAt: '2000-01-01T00:00:00.000Z' },
    { ...approvedRecord(urls.incomplete), scopes: ['download', 'repost'] }
  ];

  const result = gateDiscoveryCandidates(candidates, {
    hashtags,
    keywords,
    permissionRecords: permissions,
    now
  });

  assert.deepEqual(result.relevanceSummary, { relevant: 6, irrelevant: 0, uncertain: 0 });
  assert.deepEqual(result.permissionSummary, { permitted: 2, blocked: 4, bypassed: 0 });
  assert.deepEqual(result.permittedCandidates.map(item => item.url), [urls.hashtag, urls.irrelevant]);
  assert.deepEqual(result.relevantCandidates.map(item => item.url), [
    urls.hashtag,
    urls.savedNoPermission,
    urls.expired,
    urls.incomplete,
    urls.irrelevant,
    urls.uncertain
  ]);
  assert.deepEqual(result.decisions.map(item => item.status), [
    'permitted', 'blocked', 'blocked', 'blocked', 'permitted', 'blocked'
  ]);
  assert.equal(result.decisions[1].permission.reason, 'no_permission_record');
  assert.equal(result.decisions[2].permission.reason, 'expired');
  assert.equal(result.decisions[3].permission.reason, 'scope_incomplete');
  assert.equal(result.decisions[4].relevance.reason, 'saved_reels_relevance_bypass');
  assert.equal(result.decisions[5].permission.reason, 'no_permission_record');
});

test('gate does not mutate candidates or permission records', () => {
  const candidate = Object.freeze({
    url: 'https://www.instagram.com/reel/FixtureImmutable01/',
    source: 'hashtag',
    hashtag: '#robotic',
    title: 'Fixture',
    caption: ''
  });
  const record = Object.freeze(approvedRecord(candidate.url));
  const records = Object.freeze([record]);
  const result = gateDiscoveryCandidates([candidate], {
    hashtags,
    keywords,
    permissionRecords: records,
    now
  });
  assert.equal(result.permittedCandidates[0], candidate);
  assert.equal(candidate.caption, '');
  assert.equal(record.status, 'approved');
});


test('disabled permission gate bypasses only permission decisions and preserves relevance filtering', () => {
  const relevant = { url: 'https://www.instagram.com/reel/DebugBypassFixture01/', source: 'hashtag', hashtag: '#robotic', title: 'Robotics debug fixture', caption: '', timestamp: now / 1000, isVideo: true };
  const irrelevant = { url: 'https://www.instagram.com/reel/DebugBypassFixture02/', source: 'hashtag', hashtag: '#cooking', title: 'Weekend cooking', caption: 'A home cooking video with no technical topics', timestamp: now / 1000, isVideo: true };
  const result = gateDiscoveryCandidates([relevant, irrelevant], { hashtags, keywords, permissionRecords: [], permissionEnabled: false, now });
  assert.deepEqual(result.permissionSummary, { permitted: 0, blocked: 0, bypassed: 1 });
  assert.deepEqual(result.permittedCandidates.map(item => item.url), [relevant.url]);
  assert.deepEqual(result.decisions.map(item => item.status), ['bypassed', 'irrelevant']);
  assert.equal(result.decisions[0].permission.reason, 'permission_gate_disabled');
});
