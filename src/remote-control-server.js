import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';

const DEFAULT_PORT = 8787;
const MAX_BODY_BYTES = 8 * 1024;
const MAX_OUTPUT_BYTES = 12 * 1024;
const MAX_JOBS = 100;
const JOB_TTL_MS = 60 * 60 * 1000;
const REQUESTS_PER_MINUTE = 1200;

export function takeRemoteControlToken(env = process.env) {
  const token = typeof env.NEXORA_REMOTE_CONTROL_TOKEN === 'string'
    ? env.NEXORA_REMOTE_CONTROL_TOKEN
    : '';
  delete env.NEXORA_REMOTE_CONTROL_TOKEN;
  return token;
}

const ACTIONS = Object.freeze({
  status: null,
  doctor: ['doctor'],
  'auth.status': ['auth', 'status', '--local'],
  'permission.status': ['permission', 'status'],
  'permission.enable': ['permission', 'enable'],
  'permission.disable': ['permission', 'disable'],
  'queue.status': ['queue', '--status'],
  'autopilot.status': ['autopilot', '--status'],
  'autopilot.dry-run-once': ['autopilot', '--dry-run', '--once'],
  'autopilot.live-once': ['autopilot', '--once']
});

function sendJson(response, statusCode, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  });
  response.end(body);
}

function cleanOutput(value, maxBytes = MAX_OUTPUT_BYTES) {
  const clean = String(value || '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  return Buffer.from(clean).subarray(-maxBytes).toString('utf8');
}

export function normalizeRemoteControlAction(value) {
  const action = String(value || '').trim();
  if (!Object.hasOwn(ACTIONS, action)) {
    throw new Error('Remote command is not allowed.');
  }
  return action;
}

function authorize(request, expectedToken) {
  const header = String(request.headers.authorization || '');
  if (!header.startsWith('Bearer ')) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(expectedToken);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function readJsonBody(request) {
  const contentType = String(request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    const error = new Error('Content-Type must be application/json.');
    error.statusCode = 415;
    throw error;
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error('Request body is too large.');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('Request body must contain valid JSON.');
    error.statusCode = 400;
    throw error;
  }
}

function runCliCommand(root, args, timeoutMs = 60_000) {
  const cliPath = path.join(root, 'src', 'cli.js');
  return new Promise(resolve => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let child;

    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ...result,
        stdout: cleanOutput(stdout),
        stderr: cleanOutput(stderr)
      });
    };

    const childEnv = { ...process.env, CI: '1', NO_COLOR: '1' };
    delete childEnv.NEXORA_REMOTE_CONTROL_TOKEN;

    const timer = setTimeout(() => {
      try {
        if (child?.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM');
        else child?.kill('SIGTERM');
      } catch {}
      finish({ ok: false, code: null, timedOut: true, error: 'CLI command timed out.' });
    }, timeoutMs);
    timer.unref?.();

    try {
      child = spawn(process.execPath, [cliPath, ...args], {
        cwd: root,
        env: childEnv,
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (error) {
      finish({ ok: false, code: 127, timedOut: false, error: error.message });
      return;
    }

    child.stdout.on('data', chunk => {
      stdout = (stdout + chunk.toString()).slice(-MAX_OUTPUT_BYTES);
    });
    child.stderr.on('data', chunk => {
      stderr = (stderr + chunk.toString()).slice(-MAX_OUTPUT_BYTES);
    });
    child.once('error', error => {
      finish({ ok: false, code: 127, timedOut: false, error: error.message });
    });
    child.once('close', (code, signal) => {
      finish({
        ok: code === 0,
        code: Number.isInteger(code) ? code : 1,
        signal: signal || null,
        timedOut: false
      });
    });
  });
}

async function executeAction(action, root, runCommand) {
  if (action === 'status') {
    const checks = [
      ['auth', ['auth', 'status', '--local']],
      ['permission', ['permission', 'status']],
      ['queue', ['queue', '--status']],
      ['autopilot', ['autopilot', '--status']]
    ];
    const details = {};
    for (const [key, args] of checks) {
      details[key] = await runCommand(root, args, 60_000);
    }
    return { ok: true, code: 0, stdout: JSON.stringify(details), stderr: '' };
  }

  const args = ACTIONS[action];
  const timeoutMs = action.startsWith('autopilot.') ? 15 * 60 * 1000 : 90_000;
  return runCommand(root, args, timeoutMs);
}

function makeJobSnapshot(job) {
  return {
    id: job.id,
    action: job.action,
    state: job.state,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    result: job.result,
    error: job.error
  };
}

export function createRemoteControlServer({
  token,
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  runCommand = runCliCommand,
  now = () => Date.now()
} = {}) {
  if (typeof token !== 'string' || Buffer.byteLength(token) < 32) {
    throw new Error('NEXORA_REMOTE_CONTROL_TOKEN must contain at least 32 bytes.');
  }
  if (typeof runCommand !== 'function') throw new TypeError('runCommand must be a function.');

  const jobs = new Map();
  const requestWindows = new Map();
  let activeJobId = null;

  function pruneJobs() {
    const cutoff = now() - JOB_TTL_MS;
    for (const [id, job] of jobs) {
      if (job.finishedAt && job.finishedAt < cutoff) jobs.delete(id);
    }
    while (jobs.size >= MAX_JOBS) {
      const oldest = jobs.keys().next().value;
      if (!oldest) break;
      jobs.delete(oldest);
    }
  }

  function rateLimited(ip) {
    const timestamp = now();
    const current = requestWindows.get(ip);
    if (!current || timestamp - current.startedAt >= 60_000) {
      requestWindows.set(ip, { startedAt: timestamp, count: 1 });
      return false;
    }
    current.count += 1;
    return current.count > REQUESTS_PER_MINUTE;
  }

  const server = http.createServer(async (request, response) => {
    try {
      if (!authorize(request, token)) {
        sendJson(response, 401, { error: 'Unauthorized.' });
        return;
      }

      const ip = request.socket.remoteAddress || 'unknown';
      if (rateLimited(ip)) {
        sendJson(response, 429, { error: 'Rate limit exceeded.' });
        return;
      }

      const url = new URL(request.url || '/', 'http://127.0.0.1');

      if (request.method === 'GET' && url.pathname === '/v1/health') {
        sendJson(response, 200, { ok: true, service: 'nexora-remote-control' });
        return;
      }

      if (request.method === 'POST' && url.pathname === '/v1/commands') {
        const body = await readJsonBody(request);
        let action;
        try {
          action = normalizeRemoteControlAction(body?.action);
        } catch (error) {
          sendJson(response, 400, { error: error.message });
          return;
        }

        if (activeJobId) {
          sendJson(response, 409, { error: 'Another NEXORA command is already running.' });
          return;
        }

        pruneJobs();
        const job = {
          id: randomUUID(),
          action,
          state: 'running',
          createdAt: now(),
          startedAt: now(),
          finishedAt: null,
          result: null,
          error: null
        };
        jobs.set(job.id, job);
        activeJobId = job.id;

        void executeAction(action, root, runCommand)
          .then(result => {
            job.result = {
              ok: result?.ok === true,
              code: Number.isInteger(result?.code) ? result.code : 1,
              timedOut: result?.timedOut === true,
              stdout: cleanOutput(result?.stdout),
              stderr: cleanOutput(result?.stderr),
              error: result?.error ? cleanOutput(result.error, 1200) : null
            };
            job.state = job.result.ok ? 'completed' : 'failed';
          })
          .catch(error => {
            job.state = 'failed';
            job.error = cleanOutput(error?.message || 'Remote command failed.', 1200);
            job.result = {
              ok: false,
              code: 1,
              timedOut: false,
              stdout: '',
              stderr: '',
              error: job.error
            };
          })
          .finally(() => {
            job.finishedAt = now();
            if (activeJobId === job.id) activeJobId = null;
          });

        sendJson(response, 202, { id: job.id, action: job.action, state: job.state });
        return;
      }

      const match = request.method === 'GET'
        ? url.pathname.match(/^\/v1\/commands\/([0-9a-f-]{36})$/i)
        : null;
      if (match) {
        const job = jobs.get(match[1]);
        if (!job) {
          sendJson(response, 404, { error: 'Remote command job not found or expired.' });
          return;
        }
        sendJson(response, 200, makeJobSnapshot(job));
        return;
      }

      sendJson(response, 404, { error: 'Endpoint not found.' });
    } catch (error) {
      if (!response.headersSent) {
        sendJson(response, Number(error?.statusCode) || 500, {
          error: Number(error?.statusCode) ? error.message : 'Remote control request failed.'
        });
      } else {
        response.destroy();
      }
    }
  });

  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  return server;
}

export async function startRemoteControlServer({
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  port = process.env.NEXORA_REMOTE_CONTROL_PORT || DEFAULT_PORT,
  token = process.env.NEXORA_REMOTE_CONTROL_TOKEN
} = {}) {
  const parsedPort = Number(port);
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    throw new Error('NEXORA_REMOTE_CONTROL_PORT must be an integer from 1 to 65535.');
  }

  const server = createRemoteControlServer({ token, root });
  await new Promise((resolve, reject) => {
    const onError = error => {
      server.removeListener('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(parsedPort, '127.0.0.1');
  });

  process.stdout.write(
    '[NEXORA REMOTE CONTROL] Listening on http://127.0.0.1:' + parsedPort + '\n' +
    '[NEXORA REMOTE CONTROL] Expose this loopback service only through a trusted HTTPS tunnel.\n'
  );
  return server;
}
