import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureLocalConfig } from '../src/config-loader.js';

function makeFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-config-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const template = path.join(root, 'config.example.json');
  const local = path.join(root, 'config', 'config.json');
  fs.writeFileSync(template, '{"safe":true}\n');
  return { root, template, local };
}

test('creates local config from template on first launch', t => {
  const { template, local } = makeFixture(t);
  const result = ensureLocalConfig(local, template);
  assert.equal(result.created, true);
  assert.equal(fs.readFileSync(local, 'utf8'), '{"safe":true}\n');
});

test('does not overwrite a user config on later launches', t => {
  const { template, local } = makeFixture(t);
  fs.mkdirSync(path.dirname(local), { recursive: true });
  fs.writeFileSync(local, '{"custom":"preserve"}\n');
  const result = ensureLocalConfig(local, template);
  assert.equal(result.created, false);
  assert.equal(fs.readFileSync(local, 'utf8'), '{"custom":"preserve"}\n');
});

test('rejects a symlink as the local config file', t => {
  const { template, local, root } = makeFixture(t);
  fs.mkdirSync(path.dirname(local), { recursive: true });
  const target = path.join(root, 'outside.json');
  fs.writeFileSync(target, '{"outside":true}');
  fs.symlinkSync(target, local);
  assert.throws(() => ensureLocalConfig(local, template), /bukan symlink/);
});

test('rejects using the template path as the local config path', t => {
  const { template } = makeFixture(t);
  assert.throws(() => ensureLocalConfig(template, template), /tidak boleh sama/);
});
