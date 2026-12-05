import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeInstagramUrl,
  extractShortcode,
  shortcodeToMediaId,
  safeName,
  formatBytes,
  parseSelection
} from '../src/instagram-utils.js';

const hosts = ['instagram.com', 'www.instagram.com', 'm.instagram.com'];

test('normalizes supported Instagram URLs and strips tracking parameters', () => {
  assert.equal(
    normalizeInstagramUrl('https://m.instagram.com/reel/ABC123/?igsh=tracking#fragment', hosts),
    'https://www.instagram.com/reel/ABC123/'
  );
});

test('rejects non-Instagram hosts and credential-bearing URLs', () => {
  assert.throws(() => normalizeInstagramUrl('https://example.com/p/abc/', hosts), /Domain tidak diizinkan/);
  assert.throws(() => normalizeInstagramUrl('https://user:pass@instagram.com/p/abc/', hosts), /username\/password/);
});

test('extracts shortcode from post and reel URLs', () => {
  assert.equal(extractShortcode('https://www.instagram.com/p/AbC_12-/', hosts), 'AbC_12-');
  assert.equal(extractShortcode('https://www.instagram.com/reel/XYZ987/', hosts), 'XYZ987');
});

test('converts shortcode to decimal media ID', () => {
  assert.equal(shortcodeToMediaId('A'), '0');
  assert.equal(shortcodeToMediaId('B'), '1');
  assert.equal(shortcodeToMediaId('BA'), '64');
  assert.throws(() => shortcodeToMediaId('!'), /tidak valid/);
});

test('sanitizes file names and formats sizes', () => {
  assert.equal(safeName('../../hello world'), 'hello_world');
  assert.equal(formatBytes(1024), '1.0 KB');
});

test('parses unique selection indexes and enforces maximum count', () => {
  assert.deepEqual(parseSelection('1, 3,3,99,-1,2', 5, 3), [0, 2, 1]);
  assert.deepEqual(parseSelection('all', 10, 4), [0, 1, 2, 3]);
  assert.deepEqual(parseSelection('', 10), []);
});
