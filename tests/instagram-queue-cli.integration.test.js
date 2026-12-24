import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { scheduleNextSlot } from '../src/instagram-scheduler.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.js');

test('CLI persists approval and rejection transitions without publishing or deleting prepared media', async (t) => {
  const suffix = randomUUID();
  const dataDir = path.join(ROOT, 'data');
  const mediaDir = path.join(ROOT, 'downloads', 'instagram');
  const configPath = path.join(dataDir, `.queue-cli-test-config-${suffix}.json`);
  const queuePath = path.join(dataDir, `.queue-cli-test-queue-${suffix}.json`);
  const permissionPath = path.join(dataDir, `.queue-cli-test-permissions-${suffix}.json`);
  const queueRelativePath = path.relative(ROOT, queuePath).split(path.sep).join('/');
  const configTemplate = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'config.example.json'), 'utf8'));
  const defaultQueuePath = path.resolve(ROOT, configTemplate.scheduler.queueFile);
  const defaultQueueBefore = fs.existsSync(defaultQueuePath)
    ? fs.readFileSync(defaultQueuePath)
    : null;
  const mediaFiles = [
    path.join(mediaDir, `__queue-cli-test-${suffix}-a-raw.mp4`),
    path.join(mediaDir, `__queue-cli-test-${suffix}-a-edited.mp4`),
    path.join(mediaDir, `__queue-cli-test-${suffix}-b-raw.mp4`),
    path.join(mediaDir, `__queue-cli-test-${suffix}-b-edited.mp4`)
  ];

  const cleanup = () => {
    for (const file of [configPath, queuePath, permissionPath, ...mediaFiles]) {
      fs.rmSync(file, { force: true });
    }
  };
  t.after(cleanup);

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  configTemplate.scheduler.queueFile = queueRelativePath;
  configTemplate.permission.storeFile = path.relative(ROOT, permissionPath).split(path.sep).join('/');
  fs.writeFileSync(configPath, JSON.stringify(configTemplate, null, 2));
  fs.writeFileSync(permissionPath, JSON.stringify({ schemaVersion: 1, records: [{ url: 'https://www.instagram.com/reel/NexoraQueueTestA/', status: 'approved', evidence: 'creator-consent-fixture-2026', approvedBy: 'fixture-owner', scopes: ['download', 'edit', 'watermark', 'repost'], expiresAt: null }] }, null, 2));
  for (const file of mediaFiles) fs.writeFileSync(file, Buffer.from('fixture-only-not-a-video'));

  const options = {
    timeZone: configTemplate.scheduler.timeZone,
    slots: configTemplate.scheduler.slots,
    windowMinutes: configTemplate.scheduler.windowMinutes
  };
  const now = Date.now();
  const firstSlot = scheduleNextSlot(now, [], options);
  const firstJob = {
    id: randomUUID(),
    url: 'https://www.instagram.com/reel/NexoraQueueTestA/',
    title: 'CLI approval fixture A',
    sourceCaption: 'Fixture only',
    rawFile: path.relative(ROOT, mediaFiles[0]).split(path.sep).join('/'),
    editedFile: path.relative(ROOT, mediaFiles[1]).split(path.sep).join('/'),
    status: 'pending_approval',
    attempts: 0,
    createdAt: new Date(now).toISOString(),
    ...firstSlot
  };
  const secondSlot = scheduleNextSlot(now, [firstJob], options);
  const secondJob = {
    id: randomUUID(),
    url: 'https://www.instagram.com/reel/NexoraQueueTestB/',
    title: 'CLI rejection fixture B',
    sourceCaption: 'Fixture only',
    rawFile: path.relative(ROOT, mediaFiles[2]).split(path.sep).join('/'),
    editedFile: path.relative(ROOT, mediaFiles[3]).split(path.sep).join('/'),
    status: 'pending_approval',
    attempts: 0,
    createdAt: new Date(now).toISOString(),
    ...secondSlot
  };
  fs.writeFileSync(queuePath, JSON.stringify({
    schemaVersion: 2,
    jobs: [firstJob, secondJob],
    updatedAt: new Date(now).toISOString()
  }, null, 2));

  const runQueueCommand = (action, id) => {
    const result = spawnSync(process.execPath, [CLI, 'queue', action, id], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 15000,
      env: { ...process.env, NO_COLOR: '1', NEXORA_CONFIG_PATH: configPath }
    });
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, `queue ${action} failed:\n${result.stdout}\n${result.stderr}`);
    return result.stdout;
  };

  const approvedOutput = runQueueCommand('approve', firstJob.id);
  assert.match(approvedOutput, /\[APPROVED\]/);
  let persisted = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
  assert.equal(persisted.jobs.find(job => job.id === firstJob.id).status, 'queued');
  assert.ok(Date.parse(persisted.jobs.find(job => job.id === firstJob.id).publicationApprovedAt));

  const rejectedOutput = runQueueCommand('reject', secondJob.id);
  assert.match(rejectedOutput, /\[REJECTED\]/);
  persisted = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
  const rejected = persisted.jobs.find(job => job.id === secondJob.id);
  assert.equal(rejected.status, 'cancelled');
  assert.ok(Date.parse(rejected.publicationRejectedAt));
  assert.equal(fs.existsSync(mediaFiles[2]), true, 'reject must retain the raw prepared file');
  assert.equal(fs.existsSync(mediaFiles[3]), true, 'reject must retain the edited prepared file');

  if (defaultQueueBefore === null) {
    assert.equal(fs.existsSync(defaultQueuePath), false, 'integration test must not create or modify the production queue');
  } else {
    assert.deepEqual(fs.readFileSync(defaultQueuePath), defaultQueueBefore, 'integration test must leave the production queue byte-for-byte unchanged');
  }
});
