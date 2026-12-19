import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCandidateRelevance } from '../src/instagram-relevance.js';

const hashtags = ['#mechine', '#robotic', '#engine', '#ai', '#coding'];
const keywords = [
  'machine', 'mechine', 'machinery', 'mechanical', 'robot', 'robotic',
  'robotics', 'engine', 'automotive', 'artificial intelligence', 'ai',
  'coding', 'programming', 'software', 'developer', 'technology',
  'teknologi', 'mesin', 'robotika', 'pemrograman'
];

test('hashtag discovery retains the matching query as a relevance signal', () => {
  const result = evaluateCandidateRelevance({
    source: 'hashtag',
    hashtag: '#robotic',
    title: 'A caption without topic words',
    caption: ''
  }, { hashtags, keywords });
  assert.deepEqual(result, {
    status: 'relevant',
    reason: 'hashtag_source_match',
    matches: ['#robotic']
  });
});

test('Saved Reels match configured topic keywords in caption', () => {
  const result = evaluateCandidateRelevance({
    source: 'saved_reels',
    title: 'Robot build progress',
    caption: 'Robot build progress ✨ #robotic #engineering'
  }, { hashtags, keywords });
  assert.equal(result.status, 'relevant');
  assert.ok(result.matches.includes('robot'));
  assert.ok(result.matches.includes('robotic'));
});

test('Saved Reels match multi-word topic phrases', () => {
  const result = evaluateCandidateRelevance({
    source: 'saved_reels',
    title: 'Artificial intelligence demo',
    caption: 'A short artificial intelligence project.'
  }, { hashtags, keywords });
  assert.equal(result.status, 'relevant');
  assert.ok(result.matches.includes('artificial intelligence'));
});

test('Saved Reels with unrelated captions are marked irrelevant', () => {
  const result = evaluateCandidateRelevance({
    source: 'saved_reels',
    title: 'Kita usahakan ldm kita gak sia-sia',
    caption: 'Kita usahakan ldm kita gak sia-sia di masa tua nanti #ldr #pejuangldm'
  }, { hashtags, keywords });
  assert.equal(result.status, 'irrelevant');
  assert.deepEqual(result.matches, []);
});

test('Saved Reels with no usable title or caption are marked uncertain', () => {
  const result = evaluateCandidateRelevance({
    source: 'saved_reels',
    title: '',
    caption: ''
  }, { hashtags, keywords });
  assert.equal(result.status, 'uncertain');
  assert.equal(result.reason, 'missing_caption_and_title');
});

test('generic fallback title does not count as useful caption metadata', () => {
  const result = evaluateCandidateRelevance({
    source: 'saved_reels',
    title: 'Reel by @creator',
    caption: ''
  }, { hashtags, keywords });
  assert.equal(result.status, 'uncertain');
  assert.equal(result.reason, 'missing_caption_and_title');
});

test('generic Instagram Saved Reel placeholder is also uncertain', () => {
  const result = evaluateCandidateRelevance({
    source: 'saved_reels',
    title: 'Instagram Saved Reel',
    caption: ''
  }, { hashtags, keywords });
  assert.equal(result.status, 'uncertain');
  assert.equal(result.reason, 'missing_caption_and_title');
});

test('short keyword AI matches as a complete token, not inside unrelated words', () => {
  const result = evaluateCandidateRelevance({
    source: 'saved_reels',
    title: 'I said this was beautiful',
    caption: 'A person said the result was fine.'
  }, { hashtags: [], keywords: ['ai'] });
  assert.equal(result.status, 'irrelevant');
});

test('minimum match threshold is enforced', () => {
  const result = evaluateCandidateRelevance({
    source: 'saved_reels',
    title: 'Robot video',
    caption: '#robotic'
  }, { hashtags: [], keywords, minMatches: 3 });
  assert.equal(result.status, 'irrelevant');
});

test('filter can be explicitly disabled without changing other pipeline gates', () => {
  const result = evaluateCandidateRelevance({
    source: 'saved_reels',
    title: 'Unrelated food video',
    caption: '#quesillo'
  }, { hashtags, keywords, enabled: false });
  assert.equal(result.status, 'relevant');
  assert.equal(result.reason, 'filter_disabled');
});
