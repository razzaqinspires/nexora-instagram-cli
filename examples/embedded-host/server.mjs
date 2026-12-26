import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createNexoraBridge } from 'nexora-instagram-cli';

const HOST = process.env.HOST_BIND || '127.0.0.1';
const PORT = Number.parseInt(process.env.HOST_PORT || '8788', 10);
const TOKEN = process.env.HOST_API_TOKEN || '';
const CONFIG_PATH = process.env.NEXORA_CONFIG_PATH || 'config/config.json';

if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  throw new Error('HOST_PORT harus berupa angka antara 0 dan 65535.');
}
if (Buffer.byteLength(TOKEN, 'utf8') < 32) {
  throw new Error('HOST_API_TOKEN wajib berisi minimal 32 byte. Buat token acak dan simpan sebagai secret environment.');
}

const expectedTokenHash = createHash('sha256').update(TOKEN).digest();
const nexora = createNexoraBridge({
  configPath: CONFIG_PATH,
  logger: (line, context) => {
    process.stdout.write(`[HOST NEXORA] run=${context.runId} ${line}\n`);
  }
});

function sendJson(response, statusCode, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer'
  });
  response.end(body);
}

function authorized(request) {
  const header = request.headers.authorization;
  const candidate = typeof header === 'string' && header.startsWith('Bearer ')
    ? header.slice(7)
    : '';
  const candidateHash = createHash('sha256').update(candidate).digest();
  return candidate.length > 0 && timingSafeEqual(candidateHash, expectedTokenHash);
}

export function createHostServer() {
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url || '/', 'http://localhost');

    if (request.method === 'GET' && url.pathname === '/health') {
      return sendJson(response, 200, {
        ok: true,
        service: 'host-application',
        integration: 'nexora-embedded',
        nexoraVersion: nexora.version
      });
    }

    if (!url.pathname.startsWith('/api/nexora/')) {
      return sendJson(response, 404, { ok: false, error: 'NOT_FOUND' });
    }
    if (!authorized(request)) {
      return sendJson(response, 401, { ok: false, error: 'UNAUTHORIZED' });
    }
    if (request.method !== 'GET') {
      response.setHeader('allow', 'GET');
      return sendJson(response, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    }

    try {
      let result;
      if (url.pathname === '/api/nexora/queue/ready') {
        result = await nexora.queue.ready();
      } else if (url.pathname === '/api/nexora/auth/status') {
        result = await nexora.auth.status();
      } else if (url.pathname === '/api/nexora/doctor') {
        result = await nexora.doctor();
      } else {
        return sendJson(response, 404, { ok: false, error: 'NOT_FOUND' });
      }

      return sendJson(response, result.ok ? 200 : 503, {
        ok: result.ok,
        result
      });
    } catch (error) {
      const command = typeof error?.command === 'string' ? error.command : 'unknown';
      process.stderr.write(`[HOST NEXORA ERROR] command=${command} operation failed\n`);
      return sendJson(response, 500, {
        ok: false,
        error: 'NEXORA_OPERATION_FAILED',
        command
      });
    }
  });

  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  return server;
}

async function start() {
  const server = createHostServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, HOST, resolve);
  });

  const address = server.address();
  process.stdout.write(`[HOST READY] address=${HOST} port=${address.port} pid=${process.pid} nexora=${nexora.version}\n`);

  let closing = false;
  const shutdown = signal => {
    if (closing) return;
    closing = true;
    process.stdout.write(`[HOST SHUTDOWN] signal=${signal}\n`);
    nexora.close();
    server.close(() => process.exit(0));
    server.closeAllConnections?.();
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  return server;
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  start().catch(error => {
    process.stderr.write(`[HOST START ERROR] ${error.message}\n`);
    nexora.close();
    process.exitCode = 1;
  });
}
