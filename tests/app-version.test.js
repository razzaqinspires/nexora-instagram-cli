import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareVersions, applyApplicationVersion } from '../src/app-version.js';

test('compares numeric version components rather than lexicographic strings', () => {
  assert.equal(compareVersions('1.13.9', '1.13.10'), -1);
  assert.equal(compareVersions('1.13.10', '1.13.9'), 1);
  assert.equal(compareVersions('1.13.4', '1.13.4'), 0);
});

test('upgrades an older config to the current package version', () => {
  const config = { app: { version: '1.13.3' } };
  const result = applyApplicationVersion(config, '1.13.4');
  assert.equal(config.app.version, '1.13.4');
  assert.equal(result.upgraded, true);
  assert.equal(result.changed, true);
});

test('keeps a config at the same version and does not report a migration', () => {
  const config = { app: { version: '1.13.4' } };
  const result = applyApplicationVersion(config, '1.13.4');
  assert.equal(config.app.version, '1.13.4');
  assert.equal(result.upgraded, false);
  assert.equal(result.changed, false);
});

test('rejects malformed target versions', () => {
  assert.throws(() => applyApplicationVersion({ app: {} }, '1.13'), /Versi aplikasi tidak valid/);
});


test('committed config version matches package version and has no account username', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const config = JSON.parse(fs.readFileSync(path.join(root, 'config/config.example.json'), 'utf8'));
  assert.equal(config.app.version, pkg.version);
  assert.equal(Object.hasOwn(config.session, 'username'), false);
});
