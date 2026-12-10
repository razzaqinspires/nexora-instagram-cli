import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { diagnoseInstagramLogin } from '../src/instagram-session.js';

test('offline diagnostics reports the legacy SDK as optional when it is absent', async t => {
  let installed = true;
  try {
    await import('instagram-private-api');
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND') installed = false;
    else throw error;
  }
  if (installed) return t.skip('Legacy SDK is installed in this test environment.');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-legacy-sdk-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const result = await diagnoseInstagramLogin({
    session: { enabled: true, file: 'auth_ig/session.json' }
  }, root, { probe: true });

  assert.equal(result.sdkVersion, 'not installed (optional)');
  assert.equal(result.appVersion, 'unknown');
  assert.equal(result.sessionExists, false);
  assert.equal(result.bootstrap.attempted, false);
  assert.equal(result.bootstrap.keyAvailable, false);
  assert.equal(result.bootstrap.summary.errorClass, 'LegacySdkNotInstalled');
});
