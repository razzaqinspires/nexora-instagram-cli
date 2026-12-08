import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const RESULT_PREFIX = 'NEXORA_RESULT:';
const UPLOAD_STARTED_MARKER = 'NEXORA_UPLOAD_REQUEST_STARTED';

function pythonCandidates(root, environment = process.env) {
  const localPython = process.platform === 'win32'
    ? path.join(root, '.venv', 'Scripts', 'python.exe')
    : path.join(root, '.venv', 'bin', 'python');
  if (environment.NEXORA_PYTHON) return [[environment.NEXORA_PYTHON, []]];
  return [
    ...(fs.existsSync(localPython) ? [[localPython, []]] : []),
    ...(process.platform === 'win32' ? [['py', ['-3']], ['python', []]] : [['python3', []], ['python', []]])
  ];
}

/**
 * Run one authenticated Instagram operation through the same instagrapi CAA
 * session used for login. Session material is never passed on the command line.
 */
export async function runPythonInstagram(action, args, {
  root,
  timeoutMs = 300_000,
  env = {},
  operation = action
} = {}) {
  if (!root) throw new TypeError('Project root is required.');
  const script = path.join(root, 'python', 'auth_fallback.py');
  if (!fs.existsSync(script)) throw new Error('Python Instagram service entry point is missing.');
  if (!Array.isArray(args) || args.some(value => typeof value !== 'string')) {
    throw new TypeError('Python operation arguments must be strings.');
  }

  const candidates = pythonCandidates(root, { ...process.env, ...env });
  if (candidates.length === 0) {
    throw new Error('Python 3.11+ was not found. Install python/requirements.txt or set NEXORA_PYTHON.');
  }

  for (const [command, prefix] of candidates) {
    const result = await new Promise((resolve, reject) => {
      const child = spawn(command, [...prefix, '-u', script, action, ...args], {
        cwd: root,
        env: { ...process.env, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });
      let stdout = '';
      let stderr = '';
      let settled = false;
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        const error = new Error(`${operation} timed out after ${timeoutMs} ms. Check Instagram before retrying if publication may have started.`);
        error.code = 'ETIMEDOUT';
        error.publishRequestStarted = action === 'upload' && stdout.includes(UPLOAD_STARTED_MARKER);
        if (!settled) {
          settled = true;
          reject(error);
        }
      }, timeoutMs);
      timer.unref?.();

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        stdout += chunk;
        if (stdout.length > 8 * 1024 * 1024) child.kill('SIGTERM');
      });
      child.stderr.on('data', chunk => {
        stderr += chunk;
        if (stderr.length > 2 * 1024 * 1024) child.kill('SIGTERM');
      });
      child.once('error', error => {
        clearTimeout(timer);
        if (error.code === 'ENOENT') resolve({ missing: true, error });
        else if (!settled) {
          settled = true;
          reject(error);
        }
      });
      child.once('close', code => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve({ code: Number.isInteger(code) ? code : 1, stdout, stderr });
        }
      });
    });

    if (result.missing) continue;
    if (result.code !== 0) {
      const details = `${result.stdout || ''}\n${result.stderr || ''}`
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => line && !line.startsWith(RESULT_PREFIX) && line !== UPLOAD_STARTED_MARKER)
        .slice(-8)
        .join(' | ')
        .slice(0, 1200);
      const error = new Error(details || `${operation} failed in the Python provider (exit ${result.code}).`);
      error.code = `PYTHON_EXIT_${result.code}`;
      error.publishRequestStarted = action === 'upload' && `${result.stdout || ''}\n${result.stderr || ''}`.includes(UPLOAD_STARTED_MARKER);
      throw error;
    }

    const resultLine = (result.stdout || '').split(/\r?\n/).findLast(line => line.startsWith(RESULT_PREFIX));
    if (!resultLine) {
      if (action === 'logout') return { removed: true };
      throw new Error(`Python provider completed ${operation} without returning a structured result.`);
    }
    try {
      return JSON.parse(resultLine.slice(RESULT_PREFIX.length));
    } catch {
      throw new Error(`Python provider returned invalid JSON for ${operation}.`);
    }
  }

  throw new Error('Python executable was not found. Install Python 3.11+ or set NEXORA_PYTHON to its path.');
}

export function getPythonSessionPath(root) {
  return path.join(root, 'auth_ig', 'instagrapi-settings.json');
}
