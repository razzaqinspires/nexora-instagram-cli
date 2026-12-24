import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRemoteControlServer,
  normalizeRemoteControlAction
} from '../src/remote-control-server.js';

const TOKEN = 'a'.repeat(64);

async function createServer(t, options = {}) {
  const server = createRemoteControlServer({
    token: TOKEN,
    root: '/tmp/nexora-remote-test',
    runCommand: async (_root, args) => ({
      ok: true,
      code: 0,
      stdout: JSON.stringify(args),
      stderr: '',
      timedOut: false
    }),
    ...options
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

function headers(token = TOKEN) {
  return {
    authorization: 'Bearer ' + token,
    'content-type': 'application/json'
  };
}

test('remote actions use a strict allowlist', () => {
  assert.equal(normalizeRemoteControlAction('permission.status'), 'permission.status');
  assert.equal(normalizeRemoteControlAction('autopilot.live-once'), 'autopilot.live-once');
  assert.throws(() => normalizeRemoteControlAction('shell'), /not allowed/i);
  assert.throws(() => normalizeRemoteControlAction('autopilot --force-upload'), /not allowed/i);
});

test('remote API token is removed from the inherited environment after capture', async () => {
  const { takeRemoteControlToken } = await import('../src/remote-control-server.js');
  const env = { NEXORA_REMOTE_CONTROL_TOKEN: TOKEN, IG_USERNAME: 'fixture-user' };
  assert.equal(takeRemoteControlToken(env), TOKEN);
  assert.equal(Object.hasOwn(env, 'NEXORA_REMOTE_CONTROL_TOKEN'), false);
  assert.equal(env.IG_USERNAME, 'fixture-user');
});

test('remote control refuses short startup tokens', () => {
  assert.throws(() => createRemoteControlServer({ token: 'short' }), /at least 32 bytes/i);
});

test('all API endpoints require bearer authentication', async t => {
  const base = await createServer(t);
  const response = await fetch(base + '/v1/health');
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'Unauthorized.' });
});

test('health endpoint accepts the configured bearer token', async t => {
  const base = await createServer(t);
  const response = await fetch(base + '/v1/health', { headers: headers() });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, service: 'nexora-remote-control' });
});

test('command jobs accept an allowlisted action and return its result', async t => {
  const calls = [];
  const base = await createServer(t, {
    runCommand: async (_root, args) => {
      calls.push(args);
      return { ok: true, code: 0, stdout: 'fixture-result', stderr: '', timedOut: false };
    }
  });

  const created = await fetch(base + '/v1/commands', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ action: 'permission.status' })
  });
  assert.equal(created.status, 202);
  const job = await created.json();
  assert.match(job.id, /^[0-9a-f-]{36}$/i);
  assert.equal(job.state, 'running');

  let snapshot;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await fetch(base + '/v1/commands/' + job.id, { headers: headers() });
    snapshot = await response.json();
    if (snapshot.state !== 'running') break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }

  assert.equal(snapshot.state, 'completed');
  assert.equal(snapshot.result.stdout, 'fixture-result');
  assert.deepEqual(calls, [['permission', 'status']]);
});

test('unlisted commands are rejected before execution', async t => {
  const calls = [];
  const base = await createServer(t, {
    runCommand: async (...args) => {
      calls.push(args);
      return { ok: true, code: 0, stdout: '', stderr: '' };
    }
  });

  const response = await fetch(base + '/v1/commands', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ action: 'shell' })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(calls, []);
});

test('status action gathers diagnostics without starting an upload', async t => {
  const calls = [];
  const base = await createServer(t, {
    runCommand: async (_root, args) => {
      calls.push(args);
      return { ok: true, code: 0, stdout: 'status-fixture', stderr: '' };
    }
  });

  const created = await fetch(base + '/v1/commands', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ action: 'status' })
  });
  const job = await created.json();

  let snapshot;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const response = await fetch(base + '/v1/commands/' + job.id, { headers: headers() });
    snapshot = await response.json();
    if (snapshot.state !== 'running') break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }

  assert.equal(snapshot.state, 'completed');
  assert.deepEqual(calls, [
    ['auth', 'status', '--local'],
    ['permission', 'status'],
    ['queue', '--status'],
    ['autopilot', '--status']
  ]);
  const details = JSON.parse(snapshot.result.stdout);
  assert.equal(details.auth.stdout, 'status-fixture');
  assert.equal(details.queue.stdout, 'status-fixture');
});
