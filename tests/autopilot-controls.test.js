import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  appendAutopilotControlAudit,
  createAutopilotControlEvent,
  getAutopilotControlSnapshot,
  readAutopilotControlAudit,
  setAllAutopilotControls,
  setAutopilotControl
} from '../src/autopilot-controls.js';

function makeConfig({ permission = true, scheduler = false, publish = false, upload = false } = {}) {
  return {
    permission: { enabled: permission },
    scheduler: { enabled: scheduler },
    publish: { enabled: publish },
    download: { uploadAfterDownload: upload }
  };
}

test('control snapshot reports all four safety switches', () => {
  assert.deepEqual(getAutopilotControlSnapshot(makeConfig({
    permission: true,
    scheduler: false,
    publish: true,
    upload: false
  })), {
    permissionGate: true,
    scheduler: false,
    publish: true,
    uploadAfterDownload: false
  });
});

test('individual and all LIVE controls can be activated while Permission Gate is disabled', () => {
  const initial = makeConfig({ permission: false });
  const scheduler = setAutopilotControl(initial, 'scheduler', true);
  const armed = setAllAutopilotControls(initial, true);

  assert.equal(scheduler.scheduler.enabled, true);
  assert.equal(scheduler.permission.enabled, false);
  assert.deepEqual(getAutopilotControlSnapshot(armed), {
    permissionGate: false,
    scheduler: true,
    publish: true,
    uploadAfterDownload: true
  });
  assert.equal(initial.scheduler.enabled, false);
  assert.equal(initial.publish.enabled, false);
});

test('individual control changes only the selected setting and does not mutate input', () => {
  const initial = makeConfig();
  const next = setAutopilotControl(initial, 'publish', true);

  assert.equal(next.publish.enabled, true);
  assert.equal(next.scheduler.enabled, false);
  assert.equal(next.download.uploadAfterDownload, false);
  assert.equal(initial.publish.enabled, false);
});

test('all LIVE controls can be armed or disarmed without changing Permission Gate', () => {
  const initial = makeConfig({ permission: true });
  const armed = setAllAutopilotControls(initial, true);
  const disarmed = setAllAutopilotControls(armed, false);

  assert.deepEqual(getAutopilotControlSnapshot(armed), {
    permissionGate: true,
    scheduler: true,
    publish: true,
    uploadAfterDownload: true
  });
  assert.deepEqual(getAutopilotControlSnapshot(disarmed), {
    permissionGate: true,
    scheduler: false,
    publish: false,
    uploadAfterDownload: false
  });
  assert.equal(initial.scheduler.enabled, false);
});

test('audit log persists blocked attempts and control changes in order', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-autopilot-audit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'data', 'autopilot-control-audit.jsonl');
  const config = makeConfig();

  const blocked = createAutopilotControlEvent(config, {
    type: 'live_blocked',
    at: '2026-12-28T10:00:00.000Z',
    mode: 'autopilot-continuous',
    reason: 'scheduler.enabled=false'
  });
  appendAutopilotControlAudit(file, blocked);

  const armedConfig = setAllAutopilotControls(config, true);
  const changed = createAutopilotControlEvent(armedConfig, {
    type: 'controls_armed',
    at: '2026-12-28T10:05:00.000Z',
    reason: 'manual_control_center'
  });
  appendAutopilotControlAudit(file, changed);

  const events = readAutopilotControlAudit(file);
  assert.equal(events.length, 2);
  assert.equal(events[0].type, 'live_blocked');
  assert.equal(events[0].controls.scheduler, false);
  assert.equal(events[1].type, 'controls_armed');
  assert.equal(events[1].controls.publish, true);
});

test('audit reader rejects symlink paths', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-autopilot-audit-link-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const real = path.join(root, 'real.jsonl');
  const link = path.join(root, 'link.jsonl');
  fs.writeFileSync(real, '');
  try {
    fs.symlinkSync(real, link);
  } catch {
    t.skip('Symlink creation is not available on this platform.');
    return;
  }
  assert.throws(() => readAutopilotControlAudit(link), /bukan symlink/);
});
