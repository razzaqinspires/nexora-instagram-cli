import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getZonedParts, scheduleNextSlot } from '../src/instagram-scheduler.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.js');

function toSlotTime(totalMinutes) {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hour = Math.floor(normalized / 60);
  const minute = normalized % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

test('CLI dry-run queue-only keeps an already-due job queued and never enters upload worker', t => {
  const suffix = randomUUID();
  const dataDir = path.join(ROOT, 'data');
  const mediaDir = path.join(ROOT, 'downloads', 'instagram');
  const configPath = path.join(dataDir, `.autopilot-dry-run-config-${suffix}.json`);
  const queuePath = path.join(dataDir, `.autopilot-dry-run-queue-${suffix}.json`);
  const historyPath = path.join(dataDir, `.autopilot-dry-run-history-${suffix}.json`);
  const lockPath = path.join(dataDir, `.autopilot-dry-run-lock-${suffix}.json`);
  const rawFile = path.join(mediaDir, `__autopilot-dry-run-${suffix}-raw.mp4`);
  const editedFile = path.join(mediaDir, `__autopilot-dry-run-${suffix}-edited.mp4`);
  const relative = file => path.relative(ROOT, file).split(path.sep).join('/');
  const cleanup = () => {
    for (const file of [configPath, queuePath, historyPath, lockPath, rawFile, editedFile]) {
      fs.rmSync(file, { force: true });
    }
  };
  t.after(cleanup);

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'config.example.json'), 'utf8'));
  config.publish.enabled = false; // Even a regression cannot publish in this integration test.
  config.session.enabled = false;
  config.scheduler.queueFile = relative(queuePath);
  config.discovery.historyFile = relative(historyPath);
  config.scheduler.lockFile = relative(lockPath);

  const now = Date.now();
  const local = getZonedParts(now, config.scheduler.timeZone);
  const minuteOfDay = local.hour * 60 + local.minute;
  config.scheduler.slots = [
    toSlotTime(minuteOfDay),
    toSlotTime(minuteOfDay + 60),
    toSlotTime(minuteOfDay + 120)
  ];
  config.scheduler.windowMinutes = 60;

  const slot = scheduleNextSlot(now, [], {
    timeZone: config.scheduler.timeZone,
    slots: config.scheduler.slots,
    windowMinutes: config.scheduler.windowMinutes
  });
  assert.equal(slot.lateStart, true, 'fixture slot must be active so a live worker would try to process it');

  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
  fs.writeFileSync(rawFile, 'fixture-only-not-a-video');
  fs.writeFileSync(editedFile, 'fixture-only-not-a-video');
  const jobId = randomUUID();
  fs.writeFileSync(queuePath, JSON.stringify({
    schemaVersion: 2,
    jobs: [{
      id: jobId,
      url: 'https://www.instagram.com/reel/NexoraDryRunFixture/',
      title: 'Dry-run due-job fixture',
      sourceCaption: 'Fixture only',
      rawFile: relative(rawFile),
      editedFile: relative(editedFile),
      status: 'queued',
      attempts: 0,
      createdAt: new Date(now).toISOString(),
      ...slot
    }],
    updatedAt: new Date(now).toISOString()
  }, null, 2));

  const result = spawnSync(process.execPath, [CLI, 'autopilot', '--dry-run', '--once', '--queue-only'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 15000,
    env: { ...process.env, NO_COLOR: '1', NEXORA_CONFIG_PATH: configPath }
  });

  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, `autopilot dry-run failed:\n${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /DRY RUN aktif/);
  assert.match(result.stdout, /PUBLISH HOLD/);
  const persisted = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
  const persistedJob = persisted.jobs.find(job => job.id === jobId);
  assert.equal(persistedJob.status, 'queued');
  assert.equal(persistedJob.attempts, 0);
  assert.equal(fs.existsSync(rawFile), true);
  assert.equal(fs.existsSync(editedFile), true);
});
