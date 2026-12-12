import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  downloadInstagramReelWithApi,
  extractDirectMediaUrl,
  isInstagramReelUrl
} from '../src/instagram-reel-api.js';

test('Reel URL detection accepts public Reel paths only', () => {
  assert.equal(isInstagramReelUrl('https://www.instagram.com/reel/ABC_123/?igsh=sample'), true);
  assert.equal(isInstagramReelUrl('https://instagram.com/reels/ABC_123/'), true);
  assert.equal(isInstagramReelUrl('https://www.instagram.com/p/ABC_123/'), false);
  assert.equal(isInstagramReelUrl('https://example.com/reel/ABC_123/'), false);
});

test('direct media URL parser supports both wrapper response shapes', () => {
  assert.equal(
    extractDirectMediaUrl({ success: true, data: { url: 'https://cdn.example.com/a.mp4' } }),
    'https://cdn.example.com/a.mp4'
  );
  assert.equal(
    extractDirectMediaUrl({ success: true, data: { status: 'success', data: { url: 'https://cdn.example.com/b.mp4' } } }),
    'https://cdn.example.com/b.mp4'
  );
  assert.equal(extractDirectMediaUrl({ success: false, error: 'failed' }), null);
});

test('Reel API fallback downloads the returned video URL to the task directory', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-reel-api-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const calls = [];
  const fetchImpl = async (input, options) => {
    const url = new URL(String(input));
    calls.push({ url, options });
    if (url.hostname === 'api.example.com') {
      assert.equal(url.searchParams.get('url'), 'https://www.instagram.com/reel/ABC_123/');
      return new Response(JSON.stringify({
        success: true,
        data: { status: 'success', data: { url: 'https://cdn.example.com/video.mp4' } }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(Buffer.from('video-binary'), {
      status: 200,
      headers: { 'content-type': 'video/mp4', 'content-length': '12' }
    });
  };

  const result = await downloadInstagramReelWithApi(
    'https://www.instagram.com/reel/ABC_123/?tracking=ignored',
    directory,
    {
      endpoint: 'https://api.example.com/api/instagram',
      timeoutMs: 5000,
      maxFileSizeMB: 1,
      fetchImpl
    }
  );

  assert.equal(result.files.length, 1);
  assert.equal(fs.readFileSync(result.files[0], 'utf8'), 'video-binary');
  assert.match(path.basename(result.files[0]), /^instagram-reel-ABC_123-\d+\.mp4$/);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.redirect, 'manual');
});

test('Reel API fallback rejects non-Reel URLs and non-HTTPS endpoints before fetching', async () => {
  const fetchImpl = async () => {
    throw new Error('fetch must not run for invalid input');
  };
  await assert.rejects(
    downloadInstagramReelWithApi('https://www.instagram.com/p/ABC_123/', '/tmp/nexora-unused', {
      endpoint: 'https://api.example.com/api/instagram',
      fetchImpl
    }),
    /hanya menerima URL Reel/
  );
  await assert.rejects(
    downloadInstagramReelWithApi('https://www.instagram.com/reel/ABC_123/', '/tmp/nexora-unused', {
      endpoint: 'http://api.example.com/api/instagram',
      fetchImpl
    }),
    /HTTPS/
  );
});

test('Reel API fallback enforces the configured maximum size and removes partial output', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-reel-api-size-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const fetchImpl = async input => {
    const url = new URL(String(input));
    if (url.hostname === 'api.example.com') {
      return new Response(JSON.stringify({
        success: true,
        data: { url: 'https://cdn.example.com/video.mp4' }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(Buffer.from('video-binary'), {
      status: 200,
      headers: { 'content-type': 'video/mp4', 'content-length': '12' }
    });
  };
  await assert.rejects(
    downloadInstagramReelWithApi('https://www.instagram.com/reel/ABC_123/', directory, {
      endpoint: 'https://api.example.com/api/instagram',
      timeoutMs: 5000,
      maxFileSizeMB: 0.000001,
      fetchImpl
    }),
    /melebihi download.maxFileSizeMB/
  );
  assert.deepEqual(fs.readdirSync(directory), []);
});
