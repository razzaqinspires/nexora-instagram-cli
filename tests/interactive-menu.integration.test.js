import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { scheduleNextSlot } from '../src/instagram-scheduler.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.js');

function createConfigFixture(t) {
  const suffix = randomUUID();
  const dataDir = path.join(ROOT, 'data');
  const configPath = path.join(dataDir, '.interactive-menu-config-' + suffix + '.json');
  const queuePath = path.join(dataDir, '.interactive-menu-queue-' + suffix + '.json');
  const lockPath = path.join(dataDir, '.interactive-menu-lock-' + suffix + '.json');
  const permissionPath = path.join(dataDir, '.interactive-menu-permissions-' + suffix + '.json');
  const auditPath = path.join(dataDir, '.interactive-menu-audit-' + suffix + '.jsonl');
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'config.example.json'), 'utf8'));
  const relative = file => path.relative(ROOT, file).split(path.sep).join('/');
  config.scheduler.queueFile = relative(queuePath);
  config.scheduler.lockFile = relative(lockPath);
  config.permission.storeFile = relative(permissionPath);
  config.permission.auditFile = relative(auditPath);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

  t.after(() => {
    for (const file of [configPath, queuePath, lockPath, permissionPath, auditPath]) {
      fs.rmSync(file, { force: true });
    }
  });

  return configPath;
}

function runInteractiveCli(configPath, steps) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI], {
      cwd: ROOT,
      env: { ...process.env, NO_COLOR: '1', NEXORA_CONFIG_PATH: configPath },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let stepIndex = 0;
    let closed = false;
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Interactive CLI timed out.\n' + stdout + '\n' + stderr));
    }, 10000);

    const advance = () => {
      while (stepIndex < steps.length) {
        const step = steps[stepIndex];
        const count = stdout.split(step.prompt).length - 1;
        if (count < step.occurrence) break;
        child.stdin.write(step.answer + '\n');
        stepIndex += 1;
      }
      if (stepIndex === steps.length && !closed) child.stdin.end();
    };

    child.stdout.on('data', chunk => {
      stdout += chunk.toString();
      advance();
    });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.once('error', error => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('close', (code, signal) => {
      closed = true;
      clearTimeout(timeout);
      if (stepIndex !== steps.length) {
        reject(new Error('Not all interactive prompts were answered.\n' + stdout + '\n' + stderr));
        return;
      }
      resolve({ code, signal, stdout, stderr });
    });
  });
}

test('interactive main menu exposes all primary feature groups', async t => {
  const configPath = createConfigFixture(t);
  const result = await runInteractiveCli(configPath, [
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk keluar): ', occurrence: 1, answer: '0' }
  ]);

  assert.equal(result.code, 0, result.stderr);
  for (const label of [
    'Discovery & Search',
    'Media Operations',
    'Account & Session',
    'Publishing Queue',
    'Autopilot & Scheduler',
    'Permission Gate',
    'Configuration',
    'Diagnostics & Health',
    'Remote Control API',
    'Command Reference'
  ]) {
    assert.ok(result.stdout.includes(label), 'missing menu group: ' + label);
  }
});

test('interactive menu can open queue submenu and return to main menu without changing queue data', async t => {
  const configPath = createConfigFixture(t);
  const result = await runInteractiveCli(configPath, [
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk keluar): ', occurrence: 1, answer: '4' },
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk kembali): ', occurrence: 1, answer: '0' },
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk keluar): ', occurrence: 2, answer: '0' }
  ]);

  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.includes('PUBLISHING QUEUE'));
  assert.ok(result.stdout.includes('Tambahkan video lokal ke antrean'));
  assert.ok(result.stdout.includes('CONTROL CENTER'));
});

test('interactive Autopilot requires typed confirmation and cancels LIVE before starting it', async t => {
  const configPath = createConfigFixture(t);
  const result = await runInteractiveCli(configPath, [
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk keluar): ', occurrence: 1, answer: '5' },
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk kembali): ', occurrence: 1, answer: '4' },
    { prompt: 'Ketik PUBLISH: ', occurrence: 1, answer: 'CANCEL' },
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk keluar): ', occurrence: 2, answer: '0' }
  ]);

  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.includes('AUTOPILOT & SCHEDULER'));
  assert.ok(result.stdout.includes('Dry-run satu siklus'));
  assert.ok(result.stdout.includes('Queue-only LIVE'));
  assert.ok(result.stdout.includes('Mode LIVE dapat memublikasikan video ke Instagram.'));
  assert.ok(result.stdout.includes('Autopilot LIVE dibatalkan'));
  assert.ok(!result.stdout.includes('[MODE] LIVE aktif'));
});


test('Autopilot queue-only once shows its guide and returns to the same Control Center session', async t => {
  const configPath = createConfigFixture(t);
  const result = await runInteractiveCli(configPath, [
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk keluar): ', occurrence: 1, answer: '5' },
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk kembali): ', occurrence: 1, answer: '?' },
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk kembali): ', occurrence: 2, answer: '4' },
    { prompt: 'Ketik PUBLISH: ', occurrence: 1, answer: 'PUBLISH' },
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk keluar): ', occurrence: 2, answer: '0' }
  ]);

  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.includes('[PANDUAN LENGKAP] AUTOPILOT & SCHEDULER'));
  assert.ok(result.stdout.includes('--queue-only --once'));
  assert.ok(result.stdout.includes('[AUTOPILOT] Siklus satu-kali selesai.'));
  assert.ok(result.stdout.includes('[MENU RETURN] Aksi selesai. Kembali ke CONTROL CENTER.'));
  assert.ok(result.stdout.split('CONTROL CENTER').length - 1 >= 2);
  assert.ok(!result.stdout.includes('[POSTING]'));
  assert.ok(!result.stdout.includes('[PUBLISHED]'));
});


test('interactive manual upload accepts the displayed queue number and resolves it to the full job UUID', async t => {
  const configPath = createConfigFixture(t);
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const relative = file => path.relative(ROOT, file).split(path.sep).join('/');
  const queuePath = path.resolve(ROOT, config.scheduler.queueFile);
  const requestDir = path.join(ROOT, 'data', '.interactive-manual-requests-' + randomUUID());
  config.scheduler.manualPublishRequestDir = relative(requestDir);
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
  const jobId = randomUUID();
  const slot = scheduleNextSlot(Date.now(), [], {
    timeZone: config.scheduler.timeZone,
    slots: config.scheduler.slots,
    windowMinutes: config.scheduler.windowMinutes
  });
  fs.writeFileSync(queuePath, JSON.stringify({
    schemaVersion: 2,
    jobs: [{
      id: jobId,
      url: 'https://www.instagram.com/reel/NexoraMenuSelectionFixture/',
      title: 'Manual selection fixture',
      status: 'queued',
      rawFile: 'downloads/instagram/manual-selection-raw.mp4',
      editedFile: 'downloads/instagram/manual-selection-edited.mp4',
      attempts: 0,
      ...slot
    }],
    updatedAt: new Date().toISOString()
  }, null, 2));
  t.after(() => fs.rmSync(requestDir, { recursive: true, force: true }));

  const result = await runInteractiveCli(configPath, [
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk keluar): ', occurrence: 1, answer: '4' },
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk kembali): ', occurrence: 1, answer: '5' },
    { prompt: 'Nomor job (1-1) atau UUID lengkap (Enter untuk batal): ', occurrence: 1, answer: '1' },
    { prompt: 'Postingan nyata akan dikirim sekarang. Ketik PUBLISH NOW: ', occurrence: 1, answer: 'CANCEL' },
    { prompt: 'Pilih menu (? untuk panduan, 0 untuk keluar): ', occurrence: 2, answer: '0' }
  ]);

  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /01\. SCHEDULED/);
  assert.ok(result.stdout.includes('[SELECTED JOB] #01 · ' + jobId));
  assert.ok(result.stdout.includes('Manual upload dibatalkan; job tidak diubah.'));
  assert.equal(fs.existsSync(requestDir), false, 'cancelling after selecting a number must not create a publish request');
  const persisted = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
  assert.equal(persisted.jobs[0].status, 'queued');
  assert.equal(persisted.jobs[0].manualPublishRequestId, undefined);
});
