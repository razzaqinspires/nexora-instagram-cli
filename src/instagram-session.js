import fs from 'node:fs/promises';
import path from 'node:path';
import { createInterface, emitKeypressEvents } from 'node:readline';
import { stdin, stdout } from 'node:process';
import { performDirectInstagramLogin, formatInstagramLoginFailure, assertLoggedInIdentity, probeInstagramLoginBootstrap } from './instagram-login-flow.js';
import { withInstagramSessionLock } from './instagram-session-lock.js';

function resolveFromRoot(root, value) {
  return path.isAbsolute(value) ? value : path.resolve(root, value);
}

function sessionPaths(config, root) {
  const file = resolveFromRoot(root, config.session.file);
  return { file, directory: path.dirname(file) };
}

function deviceSeed(config, username = '') {
  return username || process.env.IG_USERNAME || 'nexora-instagram-cli';
}

const LEGACY_SDK_UNAVAILABLE = 'Provider Node.js legacy tidak disertakan dalam instalasi utama. Gunakan provider Python CAA dengan --provider python.';

function withSessionLock(root, operation, callback, logger = console.warn) {
  return withInstagramSessionLock(root, operation, callback, {
    onWait: ({ owner, waitedMs }) => logger(
      '[IG SESSION LOCK] Menunggu ' + (owner?.operation || 'operasi lain')
      + ' · PID ' + (owner?.pid || '?') + ' · ' + Math.ceil(waitedMs / 1000) + ' detik.'
    )
  });
}

async function loadLegacyApi() {
  try {
    return await import('instagram-private-api');
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND'
      && String(error.message).includes('instagram-private-api')) return null;
    throw error;
  }
}

async function createClient(seed, legacyApi = null) {
  const api = legacyApi || await loadLegacyApi();
  if (!api?.IgApiClient) throw new Error(LEGACY_SDK_UNAVAILABLE);
  const ig = new api.IgApiClient();
  ig.state.generateDevice(seed);
  return ig;
}

export async function diagnoseInstagramLogin(config, root, { probe = false } = {}) {
  const packagePath = path.join(root, 'node_modules', 'instagram-private-api', 'package.json');
  const legacyApi = await loadLegacyApi();
  let sdkVersion = legacyApi ? 'unknown' : 'not installed (optional)';
  if (legacyApi) {
    try {
      const packageInfo = JSON.parse(await fs.readFile(packagePath, 'utf8'));
      sdkVersion = String(packageInfo.version || 'unknown');
    } catch {
      // A resolvable SDK can still be diagnosed when package metadata is unavailable.
    }
  }
  const ig = legacyApi ? await createClient('nexora-auth-diagnostic', legacyApi) : null;
  const session = await getInstagramSessionStatus(config, root);
  const result = {
    nodeVersion: process.version, platform: process.platform, architecture: process.arch,
    sdkVersion, appVersion: ig?.state.appVersion || 'unknown',
    appVersionCode: ig?.state.appVersionCode || 'unknown',
    loginEndpoint: 'POST /api/v1/accounts/login/', sessionExists: session.exists,
    sessionFile: session.file, bootstrap: null
  };
  if (probe) result.bootstrap = ig
    ? await withSessionLock(root, 'Node login diagnostics probe', () => probeInstagramLoginBootstrap(ig))
    : { attempted: false, keyAvailable: false, summary: { errorClass: 'LegacySdkNotInstalled' } };
  return result;
}

export function askLine(question) {
  const rl = createInterface({ input: stdin, output: stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

export function askSecret(question) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    return Promise.reject(new Error(
      'Input password tersembunyi memerlukan terminal interaktif. Jalankan perintah di terminal atau set IG_PASSWORD sebagai environment variable sementara.'
    ));
  }

  return new Promise((resolve, reject) => {
    let value = '';
    const wasRaw = Boolean(stdin.isRaw);
    emitKeypressEvents(stdin);
    stdout.write(question);

    const cleanup = () => {
      stdin.removeListener('keypress', onKeypress);
      try { stdin.setRawMode(wasRaw); } catch { /* terminal may already be closing */ }
      stdout.write('\n');
    };

    const onKeypress = (character, key = {}) => {
      if (key.ctrl && key.name === 'c') {
        cleanup();
        reject(new Error('Input dibatalkan.'));
        return;
      }
      if (key.name === 'return' || key.name === 'enter') {
        cleanup();
        resolve(value);
        return;
      }
      if (key.name === 'backspace') {
        value = value.slice(0, -1);
        return;
      }
      if (character && !key.ctrl && !key.meta) value += character;
    };

    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('keypress', onKeypress);
  });
}

async function ensurePrivateDirectory(directory) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    await fs.chmod(directory, 0o700).catch(() => {});
  }
}

export async function persistInstagramSession(ig, config, root) {
  const { file, directory } = sessionPaths(config, root);
  await ensurePrivateDirectory(directory);

  const serialized = await ig.state.serialize();
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(temporary, `${JSON.stringify(serialized)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'w'
    });
    if (process.platform !== 'win32') {
      await fs.chmod(temporary, 0o600).catch(() => {});
    }
    await fs.rename(temporary, file);
    if (process.platform !== 'win32') {
      await fs.chmod(file, 0o600).catch(() => {});
    }
    return file;
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export async function restoreInstagramSession(config, root, { quiet = false, logger = console.log } = {}) {
  if (config.session.enabled !== true) return null;
  const { file } = sessionPaths(config, root);

  let serialized;
  try {
    serialized = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`File sesi tidak dapat dibaca (${file}): ${error.message}`);
  }

  if (!serialized || typeof serialized !== 'object' || Array.isArray(serialized)) {
    throw new Error(`Format file sesi tidak valid: ${file}`);
  }

  const ig = await createClient(deviceSeed(config));
  try {
    const user = await withSessionLock(root, 'Node session restore', async () => {
      // Compatible with the raw state JSON created by selfbot.zip:
      // ig.state.serialize() -> JSON file -> ig.state.deserialize().
      await ig.state.deserialize(serialized);
      const currentUser = await ig.account.currentUser();
      if (config.session.saveAfterRequests === true) {
        await persistInstagramSession(ig, config, root);
      }
      return currentUser;
    }, logger);
    if (!quiet) logger(`[SESSION] Sesi dipulihkan: @${user.username}`);
    return { ig, user };
  } catch (error) {
    if (error?.code === 'IG_SESSION_LOCK_TIMEOUT') throw error;
    throw new Error(
      `Sesi ditemukan tetapi tidak dapat divalidasi. Kemungkinan sesi kedaluwarsa atau ditolak Instagram. Jalankan "node src/cli.js auth login" untuk login ulang. Detail: ${error.message}`
    );
  }
}

function getTwoFactorInfo(error) {
  return error?.response?.body?.two_factor_info
    || error?.response?.body?.challenge
    || null;
}

export async function loginInstagram(config, root, usernameArg = '', { password: suppliedPassword = '', logger = console.log } = {}) {
  if (config.session.enabled !== true) {
    throw new Error('Session dinonaktifkan. Ubah session.enabled menjadi true di config/config.json.');
  }

  const username = usernameArg
    || process.env.IG_USERNAME
    || await askLine('Instagram username: ');

  if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) {
    throw new Error('Username Instagram tidak valid.');
  }

  const password = suppliedPassword || process.env.IG_PASSWORD || await askSecret('Instagram password (input disembunyikan): ');
  if (!password) throw new Error('Password kosong.');

  const ig = await createClient(username);
  logger('[LOGIN] Menyiapkan perangkat dan memulai login Instagram...');
  logger('[LOGIN] Alur legacy: generateDevice() -> launcher/sync key bootstrap -> account.login().');
  logger('[LOGIN] Password hanya dikirim jika password-encryption key berhasil diperoleh.');
  logger('[LOGIN] Login ini masih memakai endpoint legacy SDK; gunakan satu percobaan saja jika sebelumnya ditolak versi aplikasi.');

  const sessionResult = await withSessionLock(root, 'Node.js Instagram login', async () => {
    let user;
    try {
      user = await performDirectInstagramLogin(ig, username, password);
    } catch (error) {
      const twoFactor = getTwoFactorInfo(error);
      if (!twoFactor?.two_factor_identifier) {
        if (error?.response?.body?.message === 'challenge_required'
          || error?.response?.body?.challenge) {
          throw new Error(
            'Instagram meminta verifikasi keamanan tambahan. Selesaikan pemeriksaan melalui aplikasi/situs Instagram resmi, kemudian jalankan login lagi. CLI tidak mencoba melewati challenge.'
          );
        }
        throw new Error(formatInstagramLoginFailure(error, {
          appVersion: ig.state.appVersion,
          appVersionCode: ig.state.appVersionCode
        }));
      }

      logger('[LOGIN] Instagram meminta kode verifikasi dua langkah.');
      const method = (await askLine('Metode kode (1 = SMS/email, 0 = authenticator) [1]: ')) || '1';
      if (!['0', '1'].includes(method)) throw new Error('Metode 2FA harus 0 atau 1.');
      const verificationCode = await askLine('Kode verifikasi Instagram: ');
      if (!verificationCode) throw new Error('Kode verifikasi kosong.');

      user = await ig.account.twoFactorLogin({
        username,
        verificationCode,
        twoFactorIdentifier: twoFactor.two_factor_identifier,
        verificationMethod: method,
        trustThisDevice: '1'
      });
    }

    // Validate identity and persist the state before releasing the session lock.
    const verifiedUser = assertLoggedInIdentity(user, username);
    const file = await persistInstagramSession(ig, config, root);
    return { user: verifiedUser, file };
  }, logger);
  const { user: verifiedUser, file } = sessionResult;

  logger(`[OK] Login berhasil sebagai @${verifiedUser.username}`);
  logger(`[OK] Session tersimpan secara lokal: ${file}`);
  logger('[SECURITY] File sesi berisi cookie/token login. Jangan bagikan atau commit ke Git.');
  return { ig, user: verifiedUser, username: verifiedUser.username };
}

export async function importInstagramSession(sourcePath, config, root, { logger = console.log } = {}) {
  if (config.session.enabled !== true) {
    throw new Error('Session dinonaktifkan. Ubah session.enabled menjadi true di config/config.json.');
  }

  const resolvedSource = path.resolve(sourcePath);
  const target = sessionPaths(config, root);
  if (resolvedSource === target.file) {
    throw new Error('File sumber sudah merupakan file sesi aktif.');
  }

  let serialized;
  try {
    serialized = JSON.parse(await fs.readFile(resolvedSource, 'utf8'));
  } catch (error) {
    throw new Error(`Tidak dapat membaca file sesi sumber: ${error.message}`);
  }
  if (!serialized || typeof serialized !== 'object' || Array.isArray(serialized)) {
    throw new Error('Format file sesi tidak valid; diperlukan JSON hasil ig.state.serialize().');
  }

  const ig = await createClient(deviceSeed(config));
  try {
    return await withSessionLock(root, 'Node session import', async () => {
      await ig.state.deserialize(serialized);
      const user = await ig.account.currentUser();
      const file = await persistInstagramSession(ig, config, root);
      logger(`[OK] Session diimpor dan divalidasi untuk @${user.username}.`);
      logger(`[OK] Session aktif disimpan di: ${file}`);
      logger('[SECURITY] File sumber tidak diubah. Simpan file sesi dengan aman dan jangan bagikan.');
      return { user, file };
    }, logger);
  } catch (error) {
    if (error?.code === 'IG_SESSION_LOCK_TIMEOUT') throw error;
    throw new Error(`Impor session gagal divalidasi oleh Instagram: ${error.message}`);
  }
}

export async function getInstagramSessionStatus(config, root) {
  const { file } = sessionPaths(config, root);
  try {
    const stat = await fs.stat(file);
    return { exists: true, file, size: stat.size, modifiedAt: stat.mtime };
  } catch (error) {
    if (error.code === 'ENOENT') return { exists: false, file };
    throw error;
  }
}

export async function logoutInstagram(config, root, { localOnly = false, logger = console.warn } = {}) {
  const status = await getInstagramSessionStatus(config, root);
  if (!status.exists) return { removed: false, message: 'Tidak ada file sesi lokal.' };

  if (!localOnly) {
    const restored = await restoreInstagramSession(config, root, { quiet: true, logger });
    if (!restored) return { removed: false, message: 'Sesi tidak tersedia.' };
    await withSessionLock(root, 'Node Instagram logout', async () => {
      await restored.ig.account.logout();
      await fs.rm(status.file, { force: true });
    }, logger);
  } else {
    await fs.rm(status.file, { force: true });
  }
  return {
    removed: true,
    message: localOnly
      ? 'File sesi lokal dihapus. Sesi server tidak dicabut karena mode --local.'
      : 'Logout Instagram berhasil dan file sesi lokal dihapus.'
  };
}
