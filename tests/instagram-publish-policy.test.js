import test from 'node:test';
import assert from 'node:assert/strict';
import { getDownloadPublishMode } from '../src/instagram-publish-policy.js';

test('auto-publishes downloaded media when enabled in config', () => {
  assert.deepEqual(
    getDownloadPublishMode({ download: { uploadAfterDownload: true } }),
    { shouldUpload: true, automatic: true }
  );
});

test('does not auto-publish when explicitly disabled for one command', () => {
  assert.deepEqual(
    getDownloadPublishMode({ download: { uploadAfterDownload: true } }, { disabled: true }),
    { shouldUpload: false, automatic: false }
  );
});

test('explicit upload flag can enable publishing when config auto mode is off', () => {
  assert.deepEqual(
    getDownloadPublishMode({ download: { uploadAfterDownload: false } }, { requested: true }),
    { shouldUpload: true, automatic: false }
  );
});

test('does not publish by default when auto mode is off', () => {
  assert.deepEqual(
    getDownloadPublishMode({ download: { uploadAfterDownload: false } }),
    { shouldUpload: false, automatic: false }
  );
});
