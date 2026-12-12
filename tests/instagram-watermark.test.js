import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWatermarkRenderPlan, resolveWatermarkFontConfigPath, getBrandedOutputPath, getPostUploadCleanupTargets, resolveWatermarkAssetPath } from '../src/instagram-watermark.js';

test('watermark sizing stays proportional for square, portrait, and landscape video', () => {
  const square = buildWatermarkRenderPlan({ width: 1080, height: 1080 });
  const portrait = buildWatermarkRenderPlan({ width: 1080, height: 1920 });
  const landscape = buildWatermarkRenderPlan({ width: 1920, height: 1080 });
  assert.equal(square.watermarkWidth, 388);
  assert.equal(portrait.watermarkWidth, 388);
  assert.equal(landscape.watermarkWidth, 388);
  assert.equal(square.fontSize, 42);
  assert.equal(square.iconSize, 84);
  assert.equal(square.strokeWidth, 1);
  assert.equal(square.strokeColor, 'white');
  assert.equal(square.strokeOpacity, 0.5);
  assert.equal(square.textDrop, 6);
  assert.equal(square.typography, 'Space Grotesk SemiBold');
  assert.equal(square.circleIcon, true);
  assert.equal(square.singleLineLockup, true);
  assert.equal(square.margin, portrait.margin);
  assert.equal(portrait.margin, landscape.margin);
});

test('legacy font configuration resolves to bundled Space Grotesk', () => {
  assert.equal(resolveWatermarkFontConfigPath(undefined), './assets/fonts/SpaceGrotesk-SemiBold.ttf');
  assert.equal(resolveWatermarkFontConfigPath(''), './assets/fonts/SpaceGrotesk-SemiBold.ttf');
  assert.equal(resolveWatermarkFontConfigPath('./assets/fonts/InterDisplay-Bold.otf'), './assets/fonts/SpaceGrotesk-SemiBold.ttf');
  assert.equal(resolveWatermarkFontConfigPath('./custom/Brand-SemiBold.ttf'), './custom/Brand-SemiBold.ttf');
});

test('watermark filter creates a circular logo crop and a one-percent adaptive ring', () => {
  const plan = buildWatermarkRenderPlan({ width: 1080, height: 1920, opacity: 0.5, strokeColor: 'black' });
  assert.match(plan.filterComplex, /colorchannelmixer=aa=0\.5/);
  assert.match(plan.filterComplex, /overlay=x=38:y=main_h-overlay_h-38/);
  assert.match(plan.filterComplex, /crop=w=ih:h=ih/);
  assert.match(plan.filterComplex, /geq=/);
  assert.match(plan.filterComplex, /color=c=white/);
  assert.match(plan.filterComplex, /geq=r='255':g='255':b='255'/);
  assert.match(plan.filterComplex, /,128,0/);
  assert.match(plan.filterComplex, /:y=h-38-\\(84\\+text_h\\)\\/2\\+6/);
  assert.match(plan.filterComplex, /drawtext=fontfile=/);
  assert.match(plan.filterComplex, /text='@xarvionex'/);
  assert.match(plan.filterComplex, /SpaceGrotesk-SemiBold\.ttf/);
});

test('invalid watermark configuration is rejected', () => {
  assert.throws(() => buildWatermarkRenderPlan({ width: 1080, height: 1920, opacity: 1.1 }), /opacity/);
  assert.throws(() => buildWatermarkRenderPlan({ width: 1080, height: 1920, sizeRelative: 0.01 }), /sizeRelative/);
  assert.throws(() => buildWatermarkRenderPlan({ width: 1080, height: 1920, sizeRelative: 0.8 }), /sizeRelative/);
  assert.throws(() => buildWatermarkRenderPlan({ width: 0, height: 1920 }), /Resolusi/);
  assert.throws(() => buildWatermarkRenderPlan({ width: 1080, height: 1920, fontPath: '' }), /fontPath/);
  assert.throws(() => buildWatermarkRenderPlan({ width: 1080, height: 1920, strokeWidthRelative: 0.2 }), /strokeWidthRelative/);
  assert.throws(() => buildWatermarkRenderPlan({ width: 1080, height: 1920, strokeOpacity: 1.1 }), /strokeOpacity/);
});

test('branded output uses mp4 and avoids overwriting existing files', () => {
  const existing = new Set(['/downloads/reel-xarvionex.mp4']);
  const output = getBrandedOutputPath('/downloads/reel.webm', file => existing.has(file));
  assert.equal(output, '/downloads/reel-xarvionex-2.mp4');
});

test('successful publish cleanup removes both raw and edited files by default', () => {
  const targets = getPostUploadCleanupTargets('/downloads/raw.mov', '/downloads/raw-xarvionex.mp4', { deleteRawAfterUpload: true, deleteEditedAfterUpload: true });
  assert.deepEqual(targets, ['/downloads/raw.mov', '/downloads/raw-xarvionex.mp4']);
});

test('cleanup targets can independently preserve either file', () => {
  assert.deepEqual(getPostUploadCleanupTargets('/downloads/raw.mp4', '/downloads/edited.mp4', { deleteRawAfterUpload: false, deleteEditedAfterUpload: true }), ['/downloads/edited.mp4']);
  assert.deepEqual(getPostUploadCleanupTargets('/downloads/raw.mp4', '/downloads/edited.mp4', { deleteRawAfterUpload: true, deleteEditedAfterUpload: false }), ['/downloads/raw.mp4']);
  assert.deepEqual(getPostUploadCleanupTargets('/downloads/raw.mp4', '/downloads/edited.mp4', { deleteRawAfterUpload: false, deleteEditedAfterUpload: false }), []);
});

test('XARVIONEX lock-up asset exists as a compact, single-line PNG', () => {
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
  const outside = path.join(os.tmpdir(), 'nexora-outside-' + process.pid + '.png');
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

test('bundled Space Grotesk SemiBold font and OFL license are present', () => {
  const font = path.resolve('assets/fonts/SpaceGrotesk-SemiBold.ttf');
  const license = path.resolve('assets/fonts/SpaceGrotesk-OFL.txt');
  assert.equal(fs.existsSync(font), true);
  assert.ok(fs.statSync(font).size > 1000);
  assert.equal(fs.existsSync(license), true);
  assert.match(fs.readFileSync(license, 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/);
});
