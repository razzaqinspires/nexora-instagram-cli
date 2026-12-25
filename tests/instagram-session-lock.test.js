import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { withInstagramSessionLock } from '../src/instagram-session-lock.js';

const modulePath = fileURLToPath(new URL('../src/instagram-session-lock.js', import.meta.url));

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function runChild(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', code => {
      if (code === 0) resolve();
      else reject(new Error('Lock child exited ' + code + ': ' + stderr));
    });
  });
}

async function makeRoot(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-session-lock-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('serializes overlapping operations in FIFO order within one process', async t => {
  const root = await makeRoot(t);
  const events = [];
  let active = 0;
  let maximumActive = 0;
  const run = (name, duration) => withInstagramSessionLock(root, name, async () => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    events.push('start:' + name);
    await delay(duration);
    events.push('end:' + name);
    active -= 1;
  }, { pollIntervalMs: 10 });

  await Promise.all([run('first', 40), run('second', 10), run('third', 5)]);
  assert.equal(maximumActive, 1);
  assert.deepEqual(events, [
    'start:first', 'end:first',
    'start:second', 'end:second',
    'start:third', 'end:third'
  ]);
});

test('coordinates separate CLI processes using one project lock', async t => {
  const root = await makeRoot(t);
  const eventsFile = path.join(root, 'events.log');
  const moduleUrl = pathToFileURL(modulePath).href;
  const makeScript = name => [
    "import fs from 'node:fs';",
    'import { withInstagramSessionLock } from ' + JSON.stringify(moduleUrl) + ';',
    'await withInstagramSessionLock(' + JSON.stringify(root) + ', ' + JSON.stringify(name) + ', async () => {',
    '  fs.appendFileSync(' + JSON.stringify(eventsFile) + ", 'start:" + name + "\\n');",
    '  await new Promise(resolve => setTimeout(resolve, 140));',
    '  fs.appendFileSync(' + JSON.stringify(eventsFile) + ", 'end:" + name + "\\n');",
    '}, { timeoutMs: 5000, pollIntervalMs: 20 });'
  ].join('\n');

  await Promise.all([runChild(makeScript('alpha')), runChild(makeScript('beta'))]);
  const events = (await fs.readFile(eventsFile, 'utf8')).trim().split(/\r?\n/);
  assert.equal(events.length, 4);
  assert.ok(events[0].startsWith('start:'));
  assert.equal(events[1], 'end:' + events[0].slice('start:'.length));
  assert.ok(events[2].startsWith('start:'));
  assert.equal(events[3], 'end:' + events[2].slice('start:'.length));
});

test('reclaims a lock only when its recorded process no longer exists', async t => {
  const root = await makeRoot(t);
  const lockDirectory = path.join(root, 'data', '.instagram-session-lock');
  await fs.mkdir(lockDirectory, { recursive: true });
  await fs.writeFile(path.join(lockDirectory, 'owner.json'), JSON.stringify({
    schemaVersion: 1,
    pid: 2147483647,
    token: 'dead-owner-token',
    operation: 'crashed operation',
    startedAt: new Date(0).toISOString()
  }));

  const result = await withInstagramSessionLock(root, 'recovery', async () => 'acquired', {
    timeoutMs: 2000,
    pollIntervalMs: 10
  });
  assert.equal(result, 'acquired');
  await assert.rejects(fs.stat(lockDirectory), { code: 'ENOENT' });
});

test('does not remove a live owner lock when a separate process times out', async t => {
  const root = await makeRoot(t);
  const lockDirectory = path.join(root, 'data', '.instagram-session-lock');
  const ownerFile = path.join(lockDirectory, 'owner.json');
  const moduleUrl = pathToFileURL(modulePath).href;
  const script = [
    'import { withInstagramSessionLock } from ' + JSON.stringify(moduleUrl) + ';',
    'await withInstagramSessionLock(' + JSON.stringify(root) + ", 'held operation', async () => {",
    '  await new Promise(resolve => setTimeout(resolve, 400));',
    '}, { timeoutMs: 3000, pollIntervalMs: 10 });'
  ].join('\n');
  const child = runChild(script);
  let owner;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try { owner = JSON.parse(await fs.readFile(ownerFile, 'utf8')); break; }
    catch { await delay(5); }
  }
  assert.ok(owner?.pid, 'child process should create the session lock');

  await assert.rejects(
    withInstagramSessionLock(root, 'waiting operation', async () => {}, {
      timeoutMs: 60,
      pollIntervalMs: 10
    }),
    error => error.code === 'IG_SESSION_LOCK_TIMEOUT' && /held operation/.test(error.message)
  );
  assert.equal(JSON.parse(await fs.readFile(ownerFile, 'utf8')).operation, 'held operation');
  await child;
  await assert.rejects(fs.stat(lockDirectory), { code: 'ENOENT' });
});

test('releases the lock after an operation throws', async t => {
  const root = await makeRoot(t);
  await assert.rejects(
    withInstagramSessionLock(root, 'failing operation', async () => { throw new Error('fixture failure'); }),
    /fixture failure/
  );
  const result = await withInstagramSessionLock(root, 'following operation', async () => 'next operation acquired');
  assert.equal(result, 'next operation acquired');
});


test('does not reclaim a lock while a registered worker remains alive after its owner exits', async t => {
  const root = await makeRoot(t);
  const moduleUrl = pathToFileURL(modulePath).href;
  const script = [
    "import { spawn } from 'node:child_process';",
    'import { withInstagramSessionLock } from ' + JSON.stringify(moduleUrl) + ';',
    'await withInstagramSessionLock(' + JSON.stringify(root) + ", 'orphaned parent', async ({ registerWorkerPid }) => {",
    "  const worker = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 700)'], { stdio: 'ignore' });",
    '  worker.unref();',
    '  registerWorkerPid(worker.pid);',
    '  process.exit(0);',
    '});'
  ].join('\n');

  await runChild(script);
  const startedAt = Date.now();
  const result = await withInstagramSessionLock(root, 'wait for orphan worker', async () => 'recovered', {
    timeoutMs: 3000,
    pollIntervalMs: 10
  });
  assert.equal(result, 'recovered');
  assert.ok(Date.now() - startedAt >= 250, 'lock should remain held while the worker process is alive');
});
