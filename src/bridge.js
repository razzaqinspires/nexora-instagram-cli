import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeNexoraCommand } from './cli.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

export const NEXORA_VERSION = PACKAGE.version;

export const NEXORA_COMMANDS = Object.freeze([
  'help',
  'saved-reels',
  'doctor',
  'auth',
  'permission',
  'target',
  'pipeline',
  'autopilot',
  'queue',
  'download',
  'upload',
  'search',
  'config',
  'config:set'
]);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class NexoraBridgeError extends Error {
  constructor(message, { command = null, logs = [], cause = undefined } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'NexoraBridgeError';
    this.command = command;
    this.logs = Array.isArray(logs) ? logs : [];
  }
}

function requireConfirmation(value, action) {
  if (value !== true) {
    throw new NexoraBridgeError(
      `Konfirmasi eksplisit wajib sebelum ${action}. Berikan { confirmPublish: true } setelah aplikasi host memperoleh persetujuan pengguna.`
    );
  }
}

function appendOption(args, name, value) {
  if (value === undefined || value === null || value === '') return;
  args.push(name, String(value));
}

/**
 * Create an in-process NEXORA facade for a host Node.js application.
 *
 * This module does not start the interactive CLI or create an HTTP server.
 * All command calls use the host's current Node.js process and are serialized
 * against other bridge calls that share this checkout.
 */
export function createNexoraBridge(options = {}) {
  const {
    configPath = 'config/config.json',
    logger = null,
    loadEnvFile = false,
    allowPublishing = false
  } = options;

  if (typeof configPath !== 'string' || !configPath.trim()) {
    throw new TypeError('configPath harus berupa path relatif terhadap checkout NEXORA.');
  }
  if (logger !== null && typeof logger !== 'function') {
    throw new TypeError('logger harus berupa function atau null.');
  }
  if (typeof loadEnvFile !== 'boolean' || typeof allowPublishing !== 'boolean') {
    throw new TypeError('loadEnvFile dan allowPublishing harus berupa boolean.');
  }

  let disposed = false;

  const execute = async (command, args = [], callOptions = {}) => {
    if (disposed) throw new NexoraBridgeError('NEXORA bridge sudah ditutup.');
    if (typeof callOptions !== 'object' || callOptions === null || Array.isArray(callOptions)) {
      throw new TypeError('callOptions harus berupa object.');
    }
    const effectiveLogger = callOptions.logger ?? logger ?? undefined;
    try {
      return await executeNexoraCommand(command, args, {
        configPath: callOptions.configPath ?? configPath,
        logger: effectiveLogger,
        loadEnvFile: callOptions.loadEnvFile ?? loadEnvFile,
        allowPublishing: callOptions.allowPublishing === true || allowPublishing
      });
    } catch (error) {
      throw new NexoraBridgeError(error?.message || 'NEXORA command gagal.', {
        command,
        logs: error?.nexora?.logs || [],
        cause: error
      });
    }
  };

  const auth = Object.freeze({
    status: () => execute('auth', ['status', '--local']),
    verify: (provider = 'auto') => execute('auth', ['verify', '--provider', provider]),
    diagnose: ({ probe = false } = {}) => execute('auth', ['diagnose', ...(probe ? ['--probe'] : [])]),
    pythonStatus: () => execute('auth', ['python-status']),
    pythonDiagnose: () => execute('auth', ['python-diagnose']),
    pythonLogin: ({ username = '', twoFactor = false, loadEnvFile: loadCredentials = false } = {}) => {
      if (!username && !process.env.IG_USERNAME && !loadCredentials) {
        throw new NexoraBridgeError('Username wajib diisi. Kredensial harus diberikan melalui environment host atau file env lokal yang dimuat secara eksplisit.');
      }
      if (!process.env.IG_PASSWORD && !loadCredentials) {
        throw new NexoraBridgeError('IG_PASSWORD belum tersedia di environment. Jangan kirim password sebagai argumen command; gunakan secret environment host atau loadEnvFile secara eksplisit.');
      }
      if (twoFactor && !process.env.IG_VERIFICATION_CODE && !loadCredentials) {
        throw new NexoraBridgeError('IG_VERIFICATION_CODE wajib tersedia di secret environment host untuk login 2FA non-interaktif.');
      }
      return execute('auth', ['python-login', ...(username ? [username] : []), ...(twoFactor ? ['--two-factor'] : [])], {
        loadEnvFile: loadCredentials
      });
    },
    logout: ({ localOnly = true } = {}) => execute('auth', ['logout', ...(localOnly ? ['--local'] : [])])
  });

  const permission = Object.freeze({
    status: () => execute('permission', ['status']),
    enable: () => execute('permission', ['enable']),
    disable: async ({ allowPermissionBypass = false } = {}) => {
      requireConfirmation(allowPermissionBypass, 'menonaktifkan Permission Gate');
      return execute('permission', ['disable'], { allowPublishing: true });
    },
    approve: async (url, { evidence, approvedBy, allowPermissionGrant = false } = {}) => {
      requireConfirmation(allowPermissionGrant, 'memberi izin kepada NEXORA untuk memproses dan memublikasikan Reel ini');
      if (typeof evidence !== 'string' || !evidence.trim() || typeof approvedBy !== 'string' || !approvedBy.trim()) {
        throw new NexoraBridgeError('Permission approval memerlukan evidence dan approvedBy yang tidak kosong.');
      }
      const args = ['approve', String(url || '')];
      appendOption(args, '--evidence', evidence);
      appendOption(args, '--by', approvedBy);
      return execute('permission', args, { allowPublishing: true });
    },
    revoke: url => execute('permission', ['revoke', String(url || '')])
  });

  const queue = Object.freeze({
    list: () => execute('queue', []),
    ready: () => execute('queue', ['ready']),
    status: () => execute('queue', ['--status']),
    add: async (job, { confirmPublish = false } = {}) => {
      requireConfirmation(confirmPublish, 'menambahkan jadwal publikasi');
      if (!job || typeof job !== 'object') throw new TypeError('job harus berupa object.');
      const args = [
        'add',
        String(job.editedFile || ''),
        '--raw', String(job.rawFile || ''),
        '--source-url', String(job.sourceUrl || ''),
        '--after', String(job.after || '')
      ];
      appendOption(args, '--caption', job.caption);
      if (job.keepFiles === true) args.push('--keep-files');
      return execute('queue', args, { allowPublishing: true });
    },
    approve: async (jobId, { confirmPublish = false } = {}) => {
      requireConfirmation(confirmPublish, 'menyetujui job yang dapat dipublikasikan pada jadwalnya');
      return execute('queue', ['approve', String(jobId || '')], { allowPublishing: true });
    },
    reject: jobId => execute('queue', ['reject', String(jobId || '')]),
    uploadNow: async (jobId, { confirmPublish = false } = {}) => {
      requireConfirmation(confirmPublish, 'mengunggah job terpilih sekarang');
      if (!UUID_PATTERN.test(String(jobId || ''))) {
        throw new NexoraBridgeError('uploadNow memerlukan UUID job lengkap, bukan nomor urut daftar.');
      }
      return execute('queue', ['upload-now', String(jobId), '--confirm'], { allowPublishing: true });
    }
  });

  const media = Object.freeze({
    download: async (url, { caption, cover, upload = false, confirmPublish = false } = {}) => {
      const args = [String(url || '')];
      if (upload) {
        requireConfirmation(confirmPublish, 'mengunggah hasil download ke Instagram');
        args.push('--upload');
      } else {
        args.push('--no-upload');
      }
      appendOption(args, '--caption', caption);
      appendOption(args, '--cover', cover);
      return execute('download', args, { allowPublishing: upload && confirmPublish });
    },
    upload: async (file, { caption, cover, confirmPublish = false } = {}) => {
      requireConfirmation(confirmPublish, 'mengunggah media lokal ke Instagram');
      const args = [String(file || ''), '--yes'];
      appendOption(args, '--caption', caption);
      appendOption(args, '--cover', cover);
      return execute('upload', args, { allowPublishing: true });
    }
  });

  const savedReels = Object.freeze({
    refresh: () => execute('saved-reels', ['refresh'])
  });

  const autopilot = Object.freeze({
    status: () => execute('autopilot', ['--status']),
    dryRunOnce: () => execute('autopilot', ['--dry-run', '--once']),
    dryRun: () => execute('autopilot', ['--dry-run', '--once']),
    liveOnce: async ({ confirmPublish = false } = {}) => {
      requireConfirmation(confirmPublish, 'menjalankan Autopilot LIVE satu kali');
      return execute('autopilot', ['--once'], { allowPublishing: true });
    },
    queueOnce: async ({ confirmPublish = false } = {}) => {
      requireConfirmation(confirmPublish, 'menjalankan worker antrean LIVE satu kali');
      return execute('autopilot', ['--queue-only', '--once'], { allowPublishing: true });
    }
  });

  const search = (query, { type = 'all' } = {}) => {
    if (typeof query !== 'string' || !query.trim()) throw new TypeError('query pencarian wajib diisi.');
    if (!['all', 'reel', 'post', 'profile'].includes(type)) throw new TypeError('type pencarian tidak valid.');
    return execute('search', [query.trim(), '--type', type]);
  };

  const config = Object.freeze({
    show: () => execute('config', []),
    set: async (key, value, { allowPublishingChanges = false } = {}) => {
      if (['permission.enabled', 'publish.enabled', 'download.uploadAfterDownload', 'scheduler.enabled'].includes(key)) {
        requireConfirmation(allowPublishingChanges, 'mengubah pengaturan yang memengaruhi publikasi');
      }
      return execute('config:set', [String(key), JSON.stringify(value)], {
        allowPublishing: allowPublishingChanges
      });
    }
  });

  return Object.freeze({
    name: 'NEXORA',
    version: NEXORA_VERSION,
    mode: 'embedded',
    root: ROOT,
    commands: NEXORA_COMMANDS,
    execute,
    run: execute,
    search,
    auth,
    permission,
    queue,
    media,
    savedReels,
    autopilot,
    config,
    doctor: () => execute('doctor', []),
    help: () => execute('help', []),
    close: () => { disposed = true; },
    dispose: () => { disposed = true; }
  });
}
