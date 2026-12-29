import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.js');
const relative = file => path.relative(ROOT, file).split(path.sep).join('/');

test('disabled Permission Gate bypasses Autopilot permission checks and queue confirmation with an audit trail', t => {
  const suffix = randomUUID();
  const dataDir = path.join(ROOT, 'data');
  const mediaDir = path.join(ROOT, 'downloads', 'instagram');
  const configPath = path.join(dataDir, '.permission-toggle-config-' + suffix + '.json');
  const permissionPath = path.join(dataDir, '.permission-toggle-records-' + suffix + '.json');
  const auditPath = path.join(dataDir, '.permission-toggle-audit-' + suffix + '.jsonl');
  const queuePath = path.join(dataDir, '.permission-toggle-queue-' + suffix + '.json');
  const lockPath = path.join(dataDir, '.permission-toggle-lock-' + suffix + '.json');
  const rawFile = path.join(mediaDir, '__permission-toggle-' + suffix + '-raw.mp4');
  const editedFile = path.join(mediaDir, '__permission-toggle-' + suffix + '-edited.mp4');
  const cleanup = () => {
    for (const file of [configPath, permissionPath, auditPath, queuePath, lockPath, rawFile, editedFile]) fs.rmSync(file, { force: true });
  };
  t.after(cleanup);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });

  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'config.example.json'), 'utf8'));
  config.permission.enabled = true;
  config.permission.storeFile = relative(permissionPath);
  config.permission.auditFile = relative(auditPath);
  config.scheduler.queueFile = relative(queuePath);
  config.scheduler.lockFile = relative(lockPath);
  config.session.enabled = false;
  config.download.authenticatedFirst = false;
  config.download.uploadAfterDownload = true;
  config.publish.enabled = true;
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
  fs.writeFileSync(permissionPath, JSON.stringify({ schemaVersion: 1, records: [] }, null, 2));
  fs.writeFileSync(rawFile, 'fixture-only-not-a-video');
  fs.writeFileSync(editedFile, 'fixture-only-not-a-video');

  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20000,
    env: { ...process.env, NO_COLOR: '1', NEXORA_CONFIG_PATH: configPath }
  });

  const disable = run('permission', 'disable');
  assert.equal(disable.error, undefined, disable.error?.message);
  assert.equal(disable.status, 0, disable.stdout + disable.stderr);
  assert.match(disable.stdout, /DEBUG BYPASS AKTIF/);
  assert.equal(JSON.parse(fs.readFileSync(configPath, 'utf8')).permission.enabled, false);

  const bypassUrl = 'https://www.instagram.com/reel/PermissionToggleFixture01/';
  const queueAdd = run('queue', 'add', relative(editedFile), '--raw', relative(rawFile), '--source-url', bypassUrl, '--after', '5m', '--keep-files');
  assert.equal(queueAdd.error, undefined, queueAdd.error?.message);
  assert.equal(queueAdd.status, 0, queueAdd.stdout + queueAdd.stderr);
  assert.match(queueAdd.stdout, /PERMISSION BYPASS/);

  let queue = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
  assert.equal(queue.jobs.length, 1);
  assert.equal(queue.jobs[0].status, 'pending_approval');
  assert.ok(Number(queue.jobs[0].scheduledAt) > Date.now(), 'fixture job must be scheduled in the future to prevent a real upload');

  // The future slot ensures the live one-shot can release the queue job without
  // reaching the upload worker or making any Instagram request.
  const liveAutopilot = run('autopilot', '--once', '--queue-only');
  assert.equal(liveAutopilot.error, undefined, liveAutopilot.error?.message);
  assert.equal(liveAutopilot.status, 0, liveAutopilot.stdout + liveAutopilot.stderr);
  assert.match(liveAutopilot.stdout, /QUEUE BYPASS/);
  assert.match(liveAutopilot.stdout, /Siklus satu-kali selesai/);

  queue = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
  assert.equal(queue.jobs[0].status, 'queued');
  assert.equal(queue.jobs[0].permissionBypass, true);

  // Queue Backlog Drain must honor the same owner override. The deliberately
  // invalid media fixture is rejected before upload, proving the queue path
  // without making any Instagram request or publication.
  const queueDrain = run('autopilot', '--queue-drain');
  assert.equal(queueDrain.error, undefined, queueDrain.error?.message);
  assert.equal(queueDrain.status, 0, queueDrain.stdout + queueDrain.stderr);
  assert.match(queueDrain.stdout, /PERMISSION BYPASS/);
  assert.match(queueDrain.stdout, /QUEUE DRAIN/);
  assert.doesNotMatch(queueDrain.stdout, /QUEUE DRAIN BLOCKED|membutuhkan Permission Gate ENABLED/);
  queue = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
  assert.equal(queue.jobs[0].status, 'needs_review', 'invalid fixture media must be held before the upload worker');
  assert.equal(fs.existsSync(rawFile), true);
  assert.equal(fs.existsSync(editedFile), true);

  // Direct-download auto-upload remains a separate path and is not enabled by
  // this Autopilot-specific bypass.
  const directPublish = run('download', bypassUrl, '--upload');
  assert.notEqual(directPublish.status, 0);
  assert.match(directPublish.stderr + directPublish.stdout, /bypass hanya untuk debugging tanpa publikasi/);

  const enable = run('permission', 'enable');
  assert.equal(enable.error, undefined, enable.error?.message);
  assert.equal(enable.status, 0, enable.stdout + enable.stderr);
  assert.equal(JSON.parse(fs.readFileSync(configPath, 'utf8')).permission.enabled, true);

  const status = run('permission', 'status');
  assert.equal(status.status, 0, status.stdout + status.stderr);
  assert.match(status.stdout, /PERMISSION GATE\] ENABLED/);

  const audit = fs.readFileSync(auditPath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.ok(audit.some(item => item.event === 'gate_disabled'));
  assert.ok(audit.some(item => item.event === 'gate_enabled'));
  assert.ok(audit.some(item => item.event === 'bypassed' && item.operation === 'queue_add'));
  assert.ok(audit.some(item => item.event === 'bypassed' && item.operation === 'autopilot_queue_confirmation'));
  assert.ok(audit.some(item => item.event === 'bypassed' && item.operation === 'download'));
});
