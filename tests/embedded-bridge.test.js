import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createNexoraBridge, NexoraBridgeError } from '../src/bridge.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.js');

function createBridgeFixture(t) {
  const suffix = randomUUID();
  const configPath = path.join(ROOT, 'config', `.embedded-bridge-config-${suffix}.json`);
  const dataDir = path.join(ROOT, 'data');
  const queuePath = path.join(dataDir, `.embedded-bridge-queue-${suffix}.json`);
  const lockPath = path.join(dataDir, `.embedded-bridge-lock-${suffix}.json`);
  const requestDir = path.join(dataDir, `.embedded-bridge-requests-${suffix}`);
  const historyPath = path.join(dataDir, `.embedded-bridge-history-${suffix}.json`);
  const permissionPath = path.join(dataDir, `.embedded-bridge-permissions-${suffix}.json`);
  const auditPath = path.join(dataDir, `.embedded-bridge-audit-${suffix}.jsonl`);
  const relative = file => path.relative(ROOT, file).split(path.sep).join('/');
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'config.example.json'), 'utf8'));

  config.scheduler.queueFile = relative(queuePath);
  config.scheduler.lockFile = relative(lockPath);
  config.scheduler.manualPublishRequestDir = relative(requestDir);
  config.discovery.historyFile = relative(historyPath);
  config.permission.storeFile = relative(permissionPath);
  config.permission.auditFile = relative(auditPath);
  config.session.enabled = false;
  config.session.autoRestore = false;

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

  const cleanup = () => {
    for (const file of [configPath, queuePath, lockPath, historyPath, permissionPath, auditPath]) {
      fs.rmSync(file, { force: true });
    }
    fs.rmSync(requestDir, { recursive: true, force: true });
  };
  t.after(cleanup);

  return { configPath: relative(configPath), queuePath, permissionPath, config };
}

test('importing the CLI module does not start the Control Center or mutate the host config environment', () => {
  const script = `
    const module = await import('./src/cli.js');
    console.log(typeof module.executeNexoraCommand);
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 10000,
    env: { ...process.env, NO_COLOR: '1', NEXORA_CONFIG_PATH: '/tmp/host-application-config.json' }
  });

  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout.trim(), /^function$/);
  assert.doesNotMatch(result.stdout, /CONTROL CENTER|\[RUN START\]|Listening on/);
});

test('embedded bridge returns queue data and forwards logs without starting a server', async t => {
  const fixture = createBridgeFixture(t);
  const captured = [];
  const bridge = createNexoraBridge({
    configPath: fixture.configPath,
    logger: (line, context) => captured.push({ line, context })
  });

  const result = await bridge.queue.ready();

  assert.equal(bridge.mode, 'embedded');
  assert.equal(bridge.version, '1.23.0');
  assert.deepEqual(result.data, []);
  assert.equal(result.ok, true);
  assert.equal(result.command, 'queue');
  assert.ok(result.logs.some(line => line.includes('[READY QUEUE]')));
  assert.equal(typeof bridge.savedReels.refresh, 'function');
  assert.ok(captured.some(item => item.line.includes('[BRIDGE RUN START]')));
  assert.ok(captured.every(item => item.context?.runId === result.runId));
  assert.equal(typeof bridge.close, 'function');
  assert.equal(bridge.server, undefined, 'the bridge must not create or expose a second HTTP server');
});

test('embedded mode serializes concurrent command calls and keeps their logs isolated', async t => {
  const fixture = createBridgeFixture(t);
  const bridge = createNexoraBridge({ configPath: fixture.configPath });

  const [queueResult, permissionResult] = await Promise.all([
    bridge.queue.ready(),
    bridge.permission.status()
  ]);

  assert.equal(queueResult.ok, true);
  assert.equal(permissionResult.ok, true);
  assert.ok(queueResult.logs.every(line => !line.includes('[PERMISSION GATE]')));
  assert.ok(permissionResult.logs.some(line => line.includes('[PERMISSION GATE]')));
  assert.notEqual(queueResult.runId, permissionResult.runId);
});

test('publication and Permission Gate bypass commands fail closed by default', async t => {
  const fixture = createBridgeFixture(t);
  const bridge = createNexoraBridge({ configPath: fixture.configPath });
  const jobId = randomUUID();

  await assert.rejects(
    bridge.autopilot.liveOnce(),
    /Konfirmasi eksplisit wajib/
  );
  await assert.rejects(
    bridge.queue.uploadNow(jobId),
    /Konfirmasi eksplisit wajib/
  );
  await assert.rejects(
    bridge.media.upload('downloads/instagram/example.mp4'),
    /Konfirmasi eksplisit wajib/
  );
  await assert.rejects(
    bridge.permission.disable(),
    /Konfirmasi eksplisit wajib/
  );
  await assert.rejects(
    bridge.permission.approve('https://www.instagram.com/reel/NexoraPermissionFixture/', {
      evidence: 'owner consent fixture',
      approvedBy: 'host-owner'
    }),
    /Konfirmasi eksplisit wajib/
  );
  await assert.rejects(
    bridge.execute('permission', ['approve', 'https://www.instagram.com/reel/NexoraPermissionFixture/', '--evidence', 'fixture', '--by', 'host-owner']),
    NexoraBridgeError
  );
  await assert.rejects(
    bridge.execute('autopilot', ['--once']),
    NexoraBridgeError
  );
  await assert.rejects(
    bridge.execute('permission', ['disable']),
    NexoraBridgeError
  );
  assert.equal(fs.existsSync(fixture.queuePath), false, 'blocked operations must not create or modify the publishing queue');
});

test('bridge refuses continuous workers and the separate remote-control server command', async t => {
  const fixture = createBridgeFixture(t);
  const bridge = createNexoraBridge({ configPath: fixture.configPath });

  await assert.rejects(
    bridge.execute('autopilot', []),
    /Command tidak tersedia|siklus Autopilot satu-kali/
  );
  await assert.rejects(
    bridge.execute('autopilot', ['--dry-run']),
    /siklus Autopilot satu-kali/
  );
  await assert.rejects(
    bridge.execute('remote-control-server', []),
    /Command tidak tersedia/
  );
});

test('closing the bridge blocks future calls without deleting runtime data', async t => {
  const fixture = createBridgeFixture(t);
  const bridge = createNexoraBridge({ configPath: fixture.configPath });

  await bridge.queue.ready();
  bridge.close();

  await assert.rejects(bridge.queue.ready(), /bridge sudah ditutup/);
  assert.equal(fs.existsSync(fixture.configPath), true);
});

test('permission grants require explicit host confirmation and preserve the attestation', async t => {
  const fixture = createBridgeFixture(t);
  const bridge = createNexoraBridge({ configPath: fixture.configPath });
  const url = 'https://www.instagram.com/reel/NexoraPermissionFixture/';

  await assert.rejects(
    bridge.permission.approve(url, { evidence: 'owner consent', approvedBy: 'host-owner' }),
    /Konfirmasi eksplisit wajib/
  );

  const result = await bridge.permission.approve(url, {
    evidence: 'owner consent recorded by host application',
    approvedBy: 'host-owner',
    allowPermissionGrant: true
  });

  assert.equal(result.ok, true);
  const store = JSON.parse(fs.readFileSync(fixture.permissionPath, 'utf8'));
  assert.equal(store.records.length, 1);
  assert.equal(store.records[0].status, 'approved');
  assert.equal(store.records[0].approvedBy, 'host-owner');
  assert.equal(store.records[0].evidence, 'owner consent recorded by host application');
});

test('package root and bridge subpath expose the same SDK entry with TypeScript declarations', async () => {
  const rootPackage = await import('nexora-instagram-cli');
  const bridgeSubpath = await import('nexora-instagram-cli/bridge');
  const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  assert.equal(typeof rootPackage.createNexoraBridge, 'function');
  assert.equal(rootPackage.createNexoraBridge, bridgeSubpath.createNexoraBridge);
  assert.equal(rootPackage.NEXORA_VERSION, bridgeSubpath.NEXORA_VERSION);
  assert.equal(packageJson.exports['.'].types, './src/bridge.d.ts');
  assert.equal(packageJson.exports['./bridge'].types, './src/bridge.d.ts');
  assert.equal(fs.existsSync(path.join(ROOT, packageJson.exports['.'].types)), true);
});


test('a separate host project can resolve the local NEXORA package root and bridge subpath', () => {
  const hostRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-sdk-host-consumer-'));
  const packageLink = path.join(hostRoot, 'node_modules', 'nexora-instagram-cli');
  fs.mkdirSync(path.dirname(packageLink), { recursive: true });

  try {
    fs.symlinkSync(ROOT, packageLink, process.platform === 'win32' ? 'junction' : 'dir');
    const script = `
      const root = await import('nexora-instagram-cli');
      const bridge = await import('nexora-instagram-cli/bridge');
      if (typeof root.createNexoraBridge !== 'function') process.exitCode = 1;
      if (root.createNexoraBridge !== bridge.createNexoraBridge) process.exitCode = 1;
      console.log('NEXORA_HOST_CONSUMER_OK:' + root.NEXORA_VERSION);
    `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: hostRoot,
      encoding: 'utf8',
      timeout: 10000,
      env: { ...process.env, NO_COLOR: '1' }
    });

    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes('NEXORA_HOST_CONSUMER_OK:1.23.0'), result.stdout);
  } finally {
    fs.rmSync(hostRoot, { recursive: true, force: true });
  }
});
