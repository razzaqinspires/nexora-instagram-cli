import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { scheduleNextSlot, getZonedParts, zonedDateTimeToEpoch } from '../src/instagram-scheduler.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.js');

test('queue upload-now requests only the selected queued job and does not call Instagram without an enabled session', t => {
  const suffix = randomUUID();
  const dataDir = path.join(ROOT, 'data');
  const mediaDir = path.join(ROOT, 'downloads', 'instagram');
  const configPath = path.join(dataDir, `.manual-upload-test-config-${suffix}.json`);
  const queuePath = path.join(dataDir, `.manual-upload-test-queue-${suffix}.json`);
  const permissionPath = path.join(dataDir, `.manual-upload-test-permissions-${suffix}.json`);
  const historyPath = path.join(dataDir, `.manual-upload-test-history-${suffix}.json`);
  const lockPath = path.join(dataDir, `.manual-upload-test-lock-${suffix}.json`);
  const requestDir = path.join(dataDir, `.manual-upload-test-requests-${suffix}`);
  const mediaFiles = [
    path.join(mediaDir, `__manual-upload-test-${suffix}-a-raw.mp4`),
    path.join(mediaDir, `__manual-upload-test-${suffix}-a-edited.mp4`),
    path.join(mediaDir, `__manual-upload-test-${suffix}-b-raw.mp4`),
    path.join(mediaDir, `__manual-upload-test-${suffix}-b-edited.mp4`)
  ];
  const cleanup = () => {
    for (const file of [configPath, queuePath, permissionPath, historyPath, lockPath, ...mediaFiles]) {
      fs.rmSync(file, { force: true });
    }
    fs.rmSync(requestDir, { recursive: true, force: true });
  };
  t.after(cleanup);

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'config.example.json'), 'utf8'));
  config.scheduler.queueFile = path.relative(ROOT, queuePath).split(path.sep).join('/');
  config.scheduler.lockFile = path.relative(ROOT, lockPath).split(path.sep).join('/');
  config.scheduler.manualPublishRequestDir = path.relative(ROOT, requestDir).split(path.sep).join('/');
  config.discovery.historyFile = path.relative(ROOT, historyPath).split(path.sep).join('/');
  config.permission.storeFile = path.relative(ROOT, permissionPath).split(path.sep).join('/');
  config.session.enabled = false;
  config.session.autoRestore = false;
  config.publish.enabled = true;
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
  fs.writeFileSync(permissionPath, JSON.stringify({
    schemaVersion: 1,
    records: [{
      url: 'https://www.instagram.com/reel/NexoraManualUploadA/',
      status: 'approved',
      evidence: 'creator-consent-fixture-only',
      approvedBy: 'fixture-owner',
      scopes: ['download', 'edit', 'watermark', 'repost'],
      expiresAt: null
    }]
  }, null, 2));
  for (const file of mediaFiles) fs.writeFileSync(file, Buffer.from('fixture-only-not-a-video'));

  const now = Date.now();
  const options = {
    timeZone: config.scheduler.timeZone,
    slots: config.scheduler.slots,
    windowMinutes: config.scheduler.windowMinutes
  };
  const selectedSlot = scheduleNextSlot(now, [], options);
  const selectedId = randomUUID();
  const selected = {
    id: selectedId,
    url: 'https://www.instagram.com/reel/NexoraManualUploadA/',
    title: 'Selected manual upload fixture',
    sourceCaption: 'Fixture only',
    rawFile: path.relative(ROOT, mediaFiles[0]).split(path.sep).join('/'),
    editedFile: path.relative(ROOT, mediaFiles[1]).split(path.sep).join('/'),
    status: 'queued',
    attempts: 0,
    createdAt: new Date(now).toISOString(),
    ...selectedSlot
  };

  let earlier;
  let otherSlotAt;
  for (let offsetMinutes = 5; offsetMinutes <= 15; offsetMinutes += 1) {
    earlier = getZonedParts(now - offsetMinutes * 60_000, config.scheduler.timeZone);
    otherSlotAt = zonedDateTimeToEpoch(earlier.date, earlier.time, config.scheduler.timeZone);
    if (`${earlier.date}@${earlier.time}` !== selectedSlot.slotKey) break;
  }
  assert.notEqual(`${earlier.date}@${earlier.time}`, selectedSlot.slotKey);
  const other = {
    id: randomUUID(),
    url: 'https://www.instagram.com/reel/NexoraManualUploadB/',
    title: 'Other due job fixture',
    sourceCaption: 'Fixture only',
    rawFile: path.relative(ROOT, mediaFiles[2]).split(path.sep).join('/'),
    editedFile: path.relative(ROOT, mediaFiles[3]).split(path.sep).join('/'),
    status: 'queued',
    attempts: 0,
    manualSchedule: true,
    preserveFiles: true,
    createdAt: new Date(now).toISOString(),
    date: earlier.date,
    time: earlier.time,
    slotKey: `${earlier.date}@${earlier.time}`,
    slotAt: otherSlotAt,
    scheduledAt: otherSlotAt + 10_000,
    timeZone: config.scheduler.timeZone,
    lateStart: false
  };
  fs.writeFileSync(queuePath, JSON.stringify({
    schemaVersion: 2,
    jobs: [selected, other],
    updatedAt: new Date(now).toISOString()
  }, null, 2));

  const result = spawnSync(process.execPath, [CLI, 'queue', 'upload-now', selectedId, '--confirm'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 15000,
    env: { ...process.env, NO_COLOR: '1', NEXORA_CONFIG_PATH: configPath }
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, `queue upload-now failed:\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /MANUAL UPLOAD REQUEST/);
  assert.match(result.stdout, /session Instagram tidak aktif/i);

  const persisted = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
  const selectedAfter = persisted.jobs.find(job => job.id === selectedId);
  const otherAfter = persisted.jobs.find(job => job.id === other.id);
  assert.equal(selectedAfter.status, 'queued');
  assert.equal(selectedAfter.attempts, 1);
  assert.equal(selectedAfter.manualPublishRequestId, undefined);
  assert.equal(selectedAfter.manualPublishRequestedAt, undefined);
  assert.equal(otherAfter.status, 'queued');
  assert.equal(otherAfter.attempts, 0);
  assert.equal(otherAfter.preserveFiles, true);

  const archives = fs.readdirSync(requestDir).filter(name => name.endsWith('.accepted.json'));
  assert.equal(archives.length, 1, 'manual request must be acknowledged only after queue persistence');
  assert.equal(fs.existsSync(lockPath), false, 'one-shot worker fixture must release only its own lock');
  assert.equal(fs.existsSync(mediaFiles[0]), true);
  assert.equal(fs.existsSync(mediaFiles[1]), true);
  assert.equal(fs.existsSync(mediaFiles[2]), true);
  assert.equal(fs.existsSync(mediaFiles[3]), true);
});
