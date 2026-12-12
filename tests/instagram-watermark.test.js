import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveWatermarkAssetPath } from '../src/instagram-watermark.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWatermarkRenderPlan, getBrandedOutputPath, getPostUploadCleanupTargets } from '../src/instagram-watermark.js';

test('watermark sizing is based on the shorter edge for every aspect ratio', () => {
  const square = buildWatermarkRenderPlan({ width: 1080, height: 1080 });
  const portrait = buildWatermarkRenderPlan({ width: 1080, height: 1920 });
  const landscape = buildWatermarkRenderPlan({ width: 1920, height: 1080 });
  assert.equal(square.watermarkWidth, 388);
  assert.equal(portrait.watermarkWidth, 388);
  assert.equal(landscape.watermarkWidth, 388);
  assert.equal(square.fontSize, 42);
  assert.equal(square.typography, 'Inter Display Bold');
  assert.equal(square.singleLineLockup, true);
  assert.equal(square.margin, portrait.margin);
  assert.equal(portrait.margin, landscape.margin);
});

test('watermark filter applies 50 percent alpha and bottom-left placement', () => {
  const plan = buildWatermarkRenderPlan({ width: 1080, height: 1920, opacity: 0.5 });
  assert.match(plan.filterComplex, /colorchannelmixer=aa=0\.5/);
  assert.match(plan.filterComplex, /overlay=x=38:y=main_h-overlay_h-38/);
  assert.match(plan.filterComplex, /crop=w=iw\*0\.305/);
  assert.match(plan.filterComplex, /drawtext=fontfile=/);
  assert.match(plan.filterComplex, /text='@xarvionex'/);
  assert.match(plan.filterComplex, /InterDisplay-Bold\.otf/);
});

test('invalid watermark configuration is rejected', () => {
  assert.throws(() => buildWatermarkRenderPlan({ width: 1080, height: 1920, opacity: 1.1 }), /opacity/);
  assert.throws(() => buildWatermarkRenderPlan({ width: 1080, height: 1920, sizeRelative: 0.01 }), /sizeRelative/);
  assert.throws(() => buildWatermarkRenderPlan({ width: 1080, height: 1920, sizeRelative: 0.8 }), /sizeRelative/);
  assert.throws(() => buildWatermarkRenderPlan({ width: 0, height: 1920 }), /Resolusi/);
  assert.throws(() => buildWatermarkRenderPlan({ width: 1080, height: 1920, fontPath: '' }), /fontPath/);
});

test('branded output uses mp4 and avoids overwriting existing files', () => {
  const existing = new Set(['/downloads/reel-xarvionex.mp4']);
  const output = getBrandedOutputPath('/downloads/reel.webm', file => existing.has(file));
  assert.equal(output, '/downloads/reel-xarvionex-2.mp4');
});


test('successful publish cleanup removes both raw and edited files by default', () => {
  const targets = getPostUploadCleanupTargets('/downloads/raw.mov', '/downloads/raw-xarvionex.mp4', {
    deleteRawAfterUpload: true,
    deleteEditedAfterUpload: true
  });
  assert.deepEqual(targets, ['/downloads/raw.mov', '/downloads/raw-xarvionex.mp4']);
});

test('cleanup targets can independently preserve either file', () => {
  assert.deepEqual(
    getPostUploadCleanupTargets('/downloads/raw.mp4', '/downloads/edited.mp4', {
      deleteRawAfterUpload: false,
      deleteEditedAfterUpload: true
    }),
    ['/downloads/edited.mp4']
  );
  assert.deepEqual(
    getPostUploadCleanupTargets('/downloads/raw.mp4', '/downloads/edited.mp4', {
      deleteRawAfterUpload: true,
      deleteEditedAfterUpload: false
    }),
    ['/downloads/raw.mp4']
  );
  assert.deepEqual(
    getPostUploadCleanupTargets('/downloads/raw.mp4', '/downloads/edited.mp4', {
      deleteRawAfterUpload: false,
      deleteEditedAfterUpload: false
    }),
    []
  );
});

test('XARVIONEX lock-up asset exists as a compact, single-line PNG', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const lockup = path.resolve('assets/xarvionex-lockup.png');
  assert.equal(fs.existsSync(lockup), true);
  const bytes = fs.readFileSync(lockup);
  assert.equal(bytes.toString('ascii', 1, 4), 'PNG');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  assert.ok(width / height > 4);
});


test('watermark asset path must remain inside the project and cannot be a symlink', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-watermark-'));
  const assets = path.join(root, 'assets');
  fs.mkdirSync(assets, { recursive: true });
  const valid = path.join(assets, 'xarvionex-lockup.png');
  fs.writeFileSync(valid, Buffer.from([137, 80, 78, 71]));
  assert.equal(await resolveWatermarkAssetPath('./assets/xarvionex-lockup.png', root), valid);

  const outside = path.join(os.tmpdir(), `nexora-outside-${process.pid}.png`);
  fs.writeFileSync(outside, 'not a watermark');
  try {
    await assert.rejects(resolveWatermarkAssetPath(outside, root), /di dalam direktori proyek/);
    const link = path.join(assets, 'outside.png');
    try {
      fs.symlinkSync(outside, link);
      await assert.rejects(resolveWatermarkAssetPath('./assets/outside.png', root), /symlink/);
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
      t.skip('Symlink tidak diizinkan oleh lingkungan pengujian ini.');
    }
  } finally {
    fs.rmSync(outside, { force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('bundled Inter Display Bold font exists for live watermark typography', () => {
  const font = path.resolve('assets/fonts/InterDisplay-Bold.otf');
  assert.equal(fs.existsSync(font), true);
  assert.ok(fs.statSync(font).size > 1000);
});
