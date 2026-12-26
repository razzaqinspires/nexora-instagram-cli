import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const EXAMPLE_ROOT = path.dirname(fileURLToPath(import.meta.url));
const NEXORA_ROOT = path.resolve(EXAMPLE_ROOT, '../..');

function relativeToNexora(file) {
  return path.relative(NEXORA_ROOT, file).split(path.sep).join('/');
}

async function reserveLocalPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForExit(child, timeoutMs = 5000) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      reject(new Error('Host server did not shut down within the expected time.'));
    }, timeoutMs);
    const onExit = () => {
      clearTimeout(timer);
      resolve();
    };
    child.once('exit', onExit);
  });
}

const id = randomUUID();
const hostRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-embedded-host-'));
const configFile = path.join(NEXORA_ROOT, 'config', `.embedded-host-smoke-${id}.json`);
const queueFile = path.join(NEXORA_ROOT, 'data', `.embedded-host-smoke-queue-${id}.json`);
const lockFile = path.join(NEXORA_ROOT, 'data', `.embedded-host-smoke-lock-${id}.json`);
const historyFile = path.join(NEXORA_ROOT, 'data', `.embedded-host-smoke-history-${id}.json`);
const permissionFile = path.join(NEXORA_ROOT, 'data', `.embedded-host-smoke-permission-${id}.json`);
const auditFile = path.join(NEXORA_ROOT, 'data', `.embedded-host-smoke-audit-${id}.jsonl`);
const requestDir = path.join(NEXORA_ROOT, 'data', `.embedded-host-smoke-requests-${id}`);
const token = randomBytes(32).toString('hex');
let hostProcess = null;
let stdout = '';
let stderr = '';
const fixturePaths = [configFile, queueFile, lockFile, historyFile, permissionFile, auditFile, requestDir];
let ownsFixturePaths = false;

try {
  const collisions = fixturePaths.filter(file => fs.existsSync(file));
  if (collisions.length) {
    throw new Error('Refusing to overwrite an existing smoke-test fixture path: ' + collisions.join(', '));
  }
  ownsFixturePaths = true;
  const config = JSON.parse(fs.readFileSync(path.join(NEXORA_ROOT, 'config', 'config.example.json'), 'utf8'));
  config.scheduler.queueFile = relativeToNexora(queueFile);
  config.scheduler.lockFile = relativeToNexora(lockFile);
  config.scheduler.manualPublishRequestDir = relativeToNexora(requestDir);
  config.discovery.historyFile = relativeToNexora(historyFile);
  config.permission.storeFile = relativeToNexora(permissionFile);
  config.permission.auditFile = relativeToNexora(auditFile);
  config.session.enabled = false;
  config.session.autoRestore = false;

  fs.mkdirSync(path.dirname(configFile), { recursive: true });
  fs.mkdirSync(path.dirname(queueFile), { recursive: true });
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2), { mode: 0o600, flag: 'wx' });

  fs.mkdirSync(path.join(hostRoot, 'vendor'), { recursive: true });
  fs.symlinkSync(NEXORA_ROOT, path.join(hostRoot, 'vendor', 'nexora-instagram-cli'), 'dir');
  fs.copyFileSync(path.join(EXAMPLE_ROOT, 'package.json'), path.join(hostRoot, 'package.json'));
  fs.copyFileSync(path.join(EXAMPLE_ROOT, 'server.mjs'), path.join(hostRoot, 'server.mjs'));

  const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const install = spawnSync(npmCommand, [
    'install',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--package-lock=false'
  ], {
    cwd: hostRoot,
    encoding: 'utf8',
    timeout: 120_000,
    env: { ...process.env, CI: '1' }
  });
  if (install.error) throw install.error;
  if (install.status !== 0) {
    throw new Error(`Host local dependency install failed (exit ${install.status}).\n${install.stdout}\n${install.stderr}`);
  }

  assert.ok(
    fs.existsSync(path.join(hostRoot, 'node_modules', 'nexora-instagram-cli', 'src', 'bridge.js')),
    'NEXORA should be installed through file:vendor/nexora-instagram-cli'
  );

  const port = await reserveLocalPort();
  hostProcess = spawn(process.execPath, ['server.mjs'], {
    cwd: hostRoot,
    env: {
      ...process.env,
      HOST_BIND: '127.0.0.1',
      HOST_PORT: String(port),
      HOST_API_TOKEN: token,
      NEXORA_CONFIG_PATH: relativeToNexora(configFile)
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  hostProcess.stdout.setEncoding('utf8');
  hostProcess.stderr.setEncoding('utf8');
  hostProcess.stdout.on('data', chunk => { stdout += chunk; });
  hostProcess.stderr.on('data', chunk => { stderr += chunk; });

  const baseUrl = `http://127.0.0.1:${port}`;
  let health = null;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (hostProcess.exitCode !== null) {
      throw new Error(`Host server exited before ready.\n${stdout}\n${stderr}`);
    }
    try {
      const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        health = await response.json();
        break;
      }
    } catch {
      // The host is still binding; retry within a strict startup window.
    }
    await delay(100);
  }

  assert.ok(health?.ok, `Host server did not become ready.\n${stdout}\n${stderr}`);
  assert.equal(health.integration, 'nexora-embedded');
  assert.equal(health.nexoraVersion, '1.23.0');

  const unauthorized = await fetch(`${baseUrl}/api/nexora/queue/ready`);
  assert.equal(unauthorized.status, 401, 'NEXORA API must reject requests without a host token');

  const readyResponse = await fetch(`${baseUrl}/api/nexora/queue/ready`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000)
  });
  assert.equal(readyResponse.status, 200, `${stdout}\n${stderr}`);
  const readyPayload = await readyResponse.json();
  assert.equal(readyPayload.ok, true);
  assert.equal(readyPayload.result.command, 'queue');
  assert.equal(readyPayload.result.ok, true);
  assert.deepEqual(readyPayload.result.data, []);

  const authResponse = await fetch(`${baseUrl}/api/nexora/auth/status`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000)
  });
  assert.equal(authResponse.status, 200, `${stdout}\n${stderr}`);
  const authPayload = await authResponse.json();
  assert.equal(authPayload.ok, true);
  assert.equal(authPayload.result.command, 'auth');

  process.stdout.write('[PASS] external host local dependency installed\n');
  process.stdout.write('[PASS] one host HTTP server served health and NEXORA bridge routes\n');
  process.stdout.write('[PASS] bearer authentication blocks unauthenticated NEXORA API calls\n');
  process.stdout.write('[PASS] queue and local auth status returned through the in-process bridge\n');
  process.stdout.write('[PASS] no Instagram login, media download, or publication was performed\n');
} finally {
  if (hostProcess && hostProcess.exitCode === null && hostProcess.signalCode === null) {
    hostProcess.kill('SIGTERM');
    try {
      await waitForExit(hostProcess);
    } catch {
      hostProcess.kill('SIGKILL');
    }
  }
  if (ownsFixturePaths) {
    for (const file of [configFile, queueFile, lockFile, historyFile, permissionFile, auditFile]) {
      fs.rmSync(file, { force: true });
    }
    fs.rmSync(requestDir, { recursive: true, force: true });
  }
  fs.rmSync(hostRoot, { recursive: true, force: true });
}
