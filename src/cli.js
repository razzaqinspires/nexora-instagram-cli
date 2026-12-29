#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { execFile as execFileCallback, spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { parseSearchHtml, findElements, findFirst, hasClass, textContent, closestElement } from './search-html.js';
import { buildDuckDuckGoEndpoints, extractDuckDuckGoResultLinks } from './duckduckgo-search.js';
import dotenv from 'dotenv';
import { normalizeInstagramUrl, parseSelection, formatBytes } from './instagram-utils.js';
import {
  askLine,
  loginInstagram,
  restoreInstagramSession,
  getInstagramSessionStatus,
  logoutInstagram,
  importInstagramSession,
  diagnoseInstagramLogin
} from './instagram-session.js';
import { downloadWithSavedSession, fetchInstagramSourceCaption, searchInstagramUsers, searchInstagramHashtagReels, listInstagramSavedReels } from './instagram-media.js';
import { uploadInstagramVideo, isInstagramUploadVideo } from './instagram-upload.js';
import { DEFAULT_DAILY_PUBLISH_LIMIT, getDailyPublishingQuota } from './instagram-publishing-quota.js';
import { migrateLegacyBacklogJobs, getBacklogOriginalSlotAt } from './instagram-backlog-recovery.js';
import { reconcilePublishingQueue } from './instagram-queue-reconciliation.js';
import { createPreparationState, validatePreparationState, getDuePreparationSlot, upsertPreparationCycle } from './instagram-preparation-scheduler.js';
import { getDownloadPublishMode } from './instagram-publish-policy.js';
import { renderXarvionexWatermark, getPostUploadCleanupTargets } from './instagram-watermark.js';
import { extractSourceCaption, chooseUploadCaption } from './instagram-caption.js';
import { normalizeHashtags, isInstagramReelUrl, rankVideoCandidates } from './instagram-discovery.js';
import { shouldUsePublicHashtagFallback } from './instagram-discovery-fallback.js';
import { classifySearchError, summarizeSearchAttempts } from './search-diagnostics.js';
import { gateDiscoveryCandidates } from './instagram-candidate-gate.js';
import { findVideoPermission, isPermissionGateEnabled, normalizePermissionUrl, validatePermissionStore } from './instagram-permission.js';
import { runAutopilotIteration, getDiscoveryQueueStatus, shouldRunSavedReelsWatcher } from './instagram-autopilot-mode.js';
import { DEFAULT_QUEUE_DRAIN_INTERVAL_MS, getQueueDrainJobs, getMissedQueueDrainJobs, getQueueDrainWaitMs } from './instagram-queue-drain.js';
import { createSavedReelsWatchState, getSavedReelsWatchDelayMs, runSavedReelsWatchCycle, validateSavedReelsWatchState } from './instagram-saved-reels-watcher.js';
import { scheduleNextSlot, getDueJobs, rescheduleMissedJobs, getUpcomingJobs, getZonedParts, zonedDateTimeToEpoch, inspectDailySlots, validatePublishingQueue, getQueueAttribution, getQueueAttributionLabel } from './instagram-scheduler.js';
import { approvePendingApprovalJob, rejectPendingApprovalJob } from './instagram-queue-approval.js';
import { createManualPublishRequest, processManualPublishRequests } from './instagram-manual-publish.js';
import { compareVersions, applyApplicationVersion } from './app-version.js';
import { ensureLocalConfig } from './config-loader.js';
import { recordAuthSuccess, readAuthRegistry, recordAuthFailure, clearAuthRegistry } from './auth-registry.js';
import { getRequestedAuthProvider, getAuthUsername, resolveVerificationProvider } from './auth-provider.js';
import { getPythonSessionPath } from './python-instagram-provider.js';
import { withInstagramSessionLock } from './instagram-session-lock.js';
import { startRemoteControlServer, takeRemoteControlToken } from './remote-control-server.js';
import { inspectProcessLiveness } from './autopilot-process.js';
import { formatTerminalLine, formatCommandForLog } from './terminal-logger.js';
import { appendAutopilotControlAudit, createAutopilotControlEvent, getAutopilotControlSnapshot, readAutopilotControlAudit, setAllAutopilotControls, setAutopilotControl } from './autopilot-controls.js';
import {
  createAccountSafetyState,
  loadAccountSafetyState,
  saveAccountSafetyState,
  runIndependentInstagramSource,
  classifyInstagramAccountSafetyError,
  getAccountSafetyPauseUntil
} from './instagram-account-safety.js';

const execFile = promisify(execFileCallback);

async function runPythonAuth(action, args = [], extraEnv = {}) {
  const script = path.join(ROOT, 'python', 'auth_fallback.py');
  if (!fs.existsSync(script)) throw new Error('Modul fallback Python tidak ditemukan.');

  const localPython = process.platform === 'win32'
    ? path.join(ROOT, '.venv', 'Scripts', 'python.exe')
    : path.join(ROOT, '.venv', 'bin', 'python');
  const candidates = process.env.NEXORA_PYTHON
    ? [[process.env.NEXORA_PYTHON, []]]
    : [
      ...(fs.existsSync(localPython) ? [[localPython, []]] : []),
      ...(process.platform === 'win32' ? [['py', ['-3']], ['python', []]] : [['python3', []], ['python', []]])
    ];
  const scriptArgs = ['-u', script, action, ...args];

  return withInstagramSessionLock(ROOT, 'Python auth: ' + action, ({ registerWorkerPid }) => new Promise((resolve, reject) => {
    const attempt = (index) => {
      if (index >= candidates.length) {
        reject(new Error('Python tidak ditemukan. Instal Python 3.11+ atau set NEXORA_PYTHON ke executable Python.'));
        return;
      }
      const [command, prefix] = candidates[index];
      print(`[PYTHON SPAWN] action=${action} executable=${command} provider=local`);
      const embeddedOutput = typeof outputSink === 'function';
      const child = spawn(command, [...prefix, ...scriptArgs], {
        cwd: ROOT,
        env: { ...process.env, ...extraEnv },
        stdio: embeddedOutput ? ['ignore', 'pipe', 'pipe'] : 'inherit',
        windowsHide: true
      });
      const pythonBuffers = { stdout: '', stderr: '' };
      const forwardPythonChunk = (stream, label) => chunk => {
        const parts = (pythonBuffers[stream] + chunk.toString('utf8')).split(/\r?\n/);
        pythonBuffers[stream] = parts.pop() || '';
        for (const line of parts) {
          if (line) print(`[PYTHON ${label}] ${safeConsoleText(line, 2000)}`);
        }
      };
      if (embeddedOutput) {
        child.stdout?.on('data', forwardPythonChunk('stdout', 'OUT'));
        child.stderr?.on('data', forwardPythonChunk('stderr', 'ERR'));
      }
      let didSpawn = false;
      let settled = false;
      let workerPidRegistrationError = null;
      let forceKillTimer = null;
      child.once('spawn', () => {
        didSpawn = true;
        if (!Number.isSafeInteger(child.pid)) return;
        try {
          if (!registerWorkerPid(child.pid)) {
            throw new Error('Instagram session lock ownership changed before auth worker PID registration.');
          }
        } catch (error) {
          workerPidRegistrationError = error;
          child.kill('SIGTERM');
          forceKillTimer = setTimeout(() => child.kill('SIGKILL'), 5000);
          forceKillTimer.unref?.();
        }
      });
      child.once('error', (error) => {
        if (!didSpawn && error.code === 'ENOENT' && index + 1 < candidates.length) {
          attempt(index + 1);
          return;
        }
        if (!settled) { settled = true; reject(error); }
      });
      child.once('close', (code, signal) => {
        if (!didSpawn) return;
        if (embeddedOutput) {
          for (const [stream, label] of [['stdout', 'OUT'], ['stderr', 'ERR']]) {
            const remaining = pythonBuffers[stream].trim();
            if (remaining) print(`[PYTHON ${label}] ${safeConsoleText(remaining, 2000)}`);
          }
        }
        if (forceKillTimer) clearTimeout(forceKillTimer);
        const exitCode = Number.isInteger(code) ? code : 1;
        print(`[PYTHON EXIT] action=${action} code=${exitCode} signal=${signal || 'none'}`);
        let cleanupError = null;
        if (Number.isSafeInteger(child.pid)) {
          try {
            if (!registerWorkerPid(null)) {
              throw new Error('Instagram session lock ownership changed before auth worker PID cleanup.');
            }
          } catch (error) {
            cleanupError = error;
          }
        }
        if (!settled) {
          settled = true;
          if (workerPidRegistrationError || cleanupError) {
            reject(new Error(
              'Python auth child exited, but session lock owner metadata could not be updated safely: '
              + (workerPidRegistrationError || cleanupError).message
            ));
          } else {
            resolve(exitCode);
          }
        }
      });
    };
    attempt(0);
  }), {
    onWait: ({ owner, waitedMs }) => print(
      '[IG SESSION LOCK] Menunggu ' + (owner?.operation || 'operasi lain')
      + ' · PID ' + (owner?.pid || '?') + ' · ' + Math.ceil(waitedMs / 1000) + ' detik.'
    )
  });
}
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let CONFIG_PATH = assertProjectStoragePath(
  path.join(ROOT, 'config', 'config.json'),
  'config/config.json'
);
const CONFIG_TEMPLATE_PATH = path.join(ROOT, 'config', 'config.example.json');
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
let REMOTE_CONTROL_TOKEN = null;

const RUN_ID = process.env.NEXORA_RUN_ID || randomUUID().slice(0, 8);
const RUN_STARTED_AT = Date.now();
let runStarted = false;
let outputSink = null;
let commandQueue = Promise.resolve();

function print(message = '') {
  const lines = String(message).split(/\r?\n/);
  for (const line of lines) {
    if (outputSink) outputSink(line);
    else output.write(formatTerminalLine(line) + '\n');
  }
}



function safeConsoleText(value, maxLength = 200) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u001b]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function printAutopilotProgress(stage, message, timeZone = 'Asia/Jakarta') {
  const local = getZonedParts(Date.now(), timeZone);
  const second = String(local.second).padStart(2, '0');
  print(`[${local.time}:${second}] [${stage}] ${safeConsoleText(message, 500)}`);
}

const AUTOPILOT_CONTROL_AUDIT_PATH = path.join(ROOT, 'data', 'autopilot-control-audit.jsonl');

function recordAutopilotControlAudit(config, details) {
  const auditPath = assertProjectStoragePath(AUTOPILOT_CONTROL_AUDIT_PATH, 'autopilot-control-audit.jsonl');
  const event = createAutopilotControlEvent(config, details);
  appendAutopilotControlAudit(auditPath, event);
  return event;
}

function printAutopilotControlStatus(config) {
  const state = getAutopilotControlSnapshot(config);
  print('\n[AUTOPILOT LIVE CONTROLS]');
  print('Permission Gate         : ' + (state.permissionGate ? 'ENABLED' : 'DISABLED — DEBUG BYPASS'));
  print('scheduler.enabled      : ' + (state.scheduler ? 'TRUE' : 'FALSE'));
  print('publish.enabled        : ' + (state.publish ? 'TRUE' : 'FALSE'));
  print('download.uploadAfterDownload: ' + (state.uploadAfterDownload ? 'TRUE' : 'FALSE'));

  try {
    const auditPath = assertProjectStoragePath(AUTOPILOT_CONTROL_AUDIT_PATH, 'autopilot-control-audit.jsonl');
    const events = readAutopilotControlAudit(auditPath, 1000);
    const blocked = events.filter(event => event.type === 'live_blocked');
    const lastBlocked = blocked.at(-1);
    print('[LOCAL GUARD HISTORY] ' + blocked.length + ' percobaan LIVE tercatat tertahan oleh pengaman lokal.');
    if (lastBlocked) {
      print('[LAST LOCAL BLOCK] ' + safeConsoleText(lastBlocked.at, 40)
        + ' | mode=' + safeConsoleText(lastBlocked.mode, 48)
        + ' | reason=' + safeConsoleText(lastBlocked.reason, 120));
    } else {
      print('[LAST LOCAL BLOCK] Belum ada catatan pada audit lokal versi ini.');
    }
    print('[AUDIT FILE] data/autopilot-control-audit.jsonl (lokal; tidak disimpan di Git).');
  } catch (error) {
    print('[AUDIT WARNING] Riwayat pengaman tidak dapat dibaca: ' + safeConsoleText(error.message, 240));
  }

  const accountSafetyPath = assertProjectStoragePath(
    path.join(ROOT, 'data', 'instagram-account-safety.json'),
    'instagram-account-safety.json'
  );
  try {
    const accountSafety = loadAccountSafetyState(accountSafetyPath);
    if (accountSafety.triggeredAt) {
      const pauseActive = accountSafety.pausedUntil > Date.now();
      print('[INSTAGRAM SAFETY SIGNAL — LOCAL RECORD] TERCATAT');
      print('[SIGNAL] category=' + safeConsoleText(accountSafety.category, 32)
        + ' | source=' + safeConsoleText(accountSafety.source, 32)
        + ' | at=' + safeConsoleText(accountSafety.triggeredAt, 40));
      print('[PAUSE STATUS] ' + (pauseActive
        ? 'ACTIVE until ' + new Date(accountSafety.pausedUntil).toISOString()
        : 'EXPIRED'));
    } else {
      print('[INSTAGRAM SAFETY SIGNAL — LOCAL RECORD] Belum ada sinyal yang dikenali tersimpan di file lokal ini.');
    }
  } catch (error) {
    print('[INSTAGRAM SAFETY STATE WARNING] ' + safeConsoleText(error.message, 240));
  }

  print('Pemisahan status: LOCAL GUARD HISTORY = percobaan LIVE yang ditahan konfigurasi NEXORA. INSTAGRAM SAFETY SIGNAL = respons rate-limit/challenge/login/session yang pernah dikenali NEXORA. Keduanya bukan bukti formal status penalti akun Instagram.');
}

function commitAutopilotControlChange(config, nextConfig, details) {
  validateConfig(nextConfig);
  saveConfig(nextConfig);
  Object.assign(config, nextConfig);

  try {
    recordAutopilotControlAudit(config, {
      type: details.type,
      reason: details.reason || 'manual_control_center',
      setting: details.setting || null,
      enabled: details.enabled ?? null
    });
  } catch (error) {
    print('[AUDIT WARNING] Setelan tersimpan, tetapi catatan audit gagal ditulis: ' + safeConsoleText(error.message, 240));
  }

  print('[CONTROL] Setelan LIVE berhasil disimpan.');
  printAutopilotControlStatus(config);
}

function getAutopilotModeLabel(args = []) {
  if (args.includes('--queue-only')) return args.includes('--once') ? 'queue-only-once' : 'queue-only-continuous';
  return args.includes('--once') ? 'autopilot-once' : 'autopilot-continuous';
}

function reportAutopilotLiveBlocked(config, args, blockedBy) {
  try {
    recordAutopilotControlAudit(config, {
      type: 'live_blocked',
      mode: getAutopilotModeLabel(args),
      reason: blockedBy.join(', ')
    });
  } catch (error) {
    print('[AUDIT WARNING] Percobaan LIVE tertahan, tetapi audit lokal gagal ditulis: ' + safeConsoleText(error.message, 240));
  }

  const state = getAutopilotControlSnapshot(config);
  print('\n[AUTOPILOT BLOCKED — SAFETY CONFIG]');
  print('LIVE tidak dimulai. Pengaman konfigurasi masih nonaktif: ' + blockedBy.join(', '));
  print('Permission Gate             : ' + (state.permissionGate ? 'ENABLED' : 'DISABLED — DEBUG BYPASS'));
  print('scheduler.enabled           : ' + (state.scheduler ? 'TRUE' : 'FALSE'));
  print('publish.enabled             : ' + (state.publish ? 'TRUE' : 'FALSE'));
  print('download.uploadAfterDownload: ' + (state.uploadAfterDownload ? 'TRUE' : 'FALSE'));
  print('Worker, discovery, Saved Reels watcher, dan request Instagram tidak dimulai.');
  print('Buka npm start > 5 > 10 untuk melihat atau mengubah kontrol secara manual.');
  print('Catatan: ini adalah blokir guard lokal NEXORA, bukan bukti akun ditandai oleh Instagram.');
  return { blocked: true, blockedBy };
}

const VERSION_ARGS = new Map([
  ['yt-dlp', ['--version']],
  ['gallery-dl', ['--version']],
  ['ffmpeg', ['-version']],
  ['ffprobe', ['-version']],
  ['curl', ['--version']]
]);

async function commandExists(command) {
  try {
    await execFile(command, VERSION_ARGS.get(command) || ['--version'], {
      timeout: 8000,
      maxBuffer: 1024 * 1024,
      windowsHide: true
    });
    return true;
  } catch (error) {
    // A command returning a non-zero version/help result is still installed.
    return error?.code !== 'ENOENT' && error?.code !== 'EACCES';
  }
}

function summarizeFetchError(error) {
  const code = error?.cause?.code || error?.code || '';
  const allowed = /^(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|EAI_AGAIN|CERT_HAS_EXPIRED|UNABLE_TO_VERIFY_LEAF_SIGNATURE|HTTP_ERROR|HTTP_[1-5][0-9]{2}|NO_RESULTS)$/;
  return allowed.test(code) ? code : (error?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_ERROR');
}

function fail(message, code = 1) {
  print(`\n[ERROR] ${message}`);
  process.exitCode = code;
}

function loadConfig() {
  const configFile = ensureLocalConfig(CONFIG_PATH, CONFIG_TEMPLATE_PATH);
  if (configFile.created) print('[CONFIG] Membuat config/config.json lokal dari template; file ini diabaikan Git.');
  const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  // Upgrade existing installations to automatic publish-after-download.
  // This is the requested v1.5.0 default; the setting remains user-editable.
  const previousVersion = config.app?.version || '0.0.0';
  const needsAutoUploadMigration = compareVersions(previousVersion, '1.5.0') < 0;
  const needsBrandingMigration = compareVersions(previousVersion, '1.6.0') < 0;
  const needsCleanupMigration = compareVersions(previousVersion, '1.9.2') < 0;
  const needsCaptionMigration = compareVersions(previousVersion, '1.10.0') < 0;
  const needsDiscoveryMigration = compareVersions(previousVersion, '1.11.0') < 0;
  const needsSchedulerMigration = compareVersions(previousVersion, '1.12.0') < 0;
  const needsWatermarkLockupMigration = compareVersions(previousVersion, '1.13.0') < 0;
  const needsWatermarkTypographyMigration = compareVersions(previousVersion, '1.20.0') < 0;
  const needsWatermarkCircleMigration = compareVersions(previousVersion, '1.21.0') < 0;
  const needsWatermarkPolishMigration = compareVersions(previousVersion, '1.22.0') < 0;
  const needsHashtagSearchMigration = config.search?.useAuthenticatedHashtagSearch == null || config.search?.authenticatedHashtagDelayMs == null;
  const needsSavedReelsMigration = config.discovery?.savedReels?.enabled == null
    || config.discovery?.savedReels?.limit == null
    || config.discovery?.savedReels?.watchEnabled == null
    || config.discovery?.savedReels?.watchIntervalSeconds == null
    || config.discovery?.savedReels?.watchStateFile == null;
  const needsRelevanceMigration = config.discovery?.relevance?.enabled == null || !Array.isArray(config.discovery?.relevance?.keywords) || config.discovery?.relevance?.minMatches == null;
  const needsPermissionMigration = config.permission?.enabled === undefined || config.permission?.auditFile === undefined || config.permission?.storeFile === undefined;
  const versionState = applyApplicationVersion(config, APP_VERSION);
  const needsVersionUpdate = versionState.changed;
  const hasLegacyTrackedUsername = typeof config.session?.username === 'string' && config.session.username.length > 0;
  if (config.session && Object.hasOwn(config.session, 'username')) delete config.session.username;
  config.download ??= {};
  config.permission = { enabled: true, auditFile: './data/permission-bypass-audit.jsonl', storeFile: './data/creator-permissions.json', ...(config.permission || {}) };
  config.search = { useAuthenticatedHashtagSearch: true, authenticatedHashtagDelayMs: 5000, ...(config.search || {}) };
  config.discovery = { enabled: true, hashtags: ['#mechine', '#robotic', '#engine', '#ai', '#coding'], maxAgeDays: 30, candidatesPerHashtag: 8, maxPerRun: 3, historyFile: './data/discovery-seen.json', ...(config.discovery || {}) };
  config.discovery.savedReels = {
    enabled: true,
    limit: 20,
    watchEnabled: true,
    watchIntervalSeconds: 60,
    watchStateFile: './data/saved-reels-watch.json',
    ...(config.discovery.savedReels || {})
  };
  config.discovery.relevance = {
    enabled: true,
    keywords: ["machine","mechine","machinery","mechanical","robot","robotic","robotics","engine","automotive","artificial intelligence","ai","coding","programming","software","developer","technology","teknologi","mesin","robotika","pemrograman"],
    minMatches: 1,
    ...(config.discovery.relevance || {})
  };
  config.scheduler = { enabled: true, timeZone: 'Asia/Jakarta', slots: ['09:00', '12:00', '18:00'], windowMinutes: 120, scanIntervalMinutes: 15, pollIntervalSeconds: 30, maxRetries: 5, queueFile: './data/publishing-queue.json', lockFile: './data/autopilot.lock', manualPublishRequestDir: './data/manual-publish-requests', ...(config.scheduler || {}) };
  if (needsSchedulerMigration && config.discovery.maxPerRun === 1) config.discovery.maxPerRun = 3;
  config.download.uploadAfterDownload ??= true;
  config.publish = {
    enabled: true,
    confirmBeforeUpload: false,
    maxFileSizeMB: 250,
    autoConvertMp4: true,
    coverFrameSecond: 1.0,
    coverImagePath: '',
    transcodeDelayMs: 7000,
    uploadTimeoutMs: 900000,
    mediaType: 'feed',
    defaultCaption: '',
    preserveSourceCaption: true,
    ...(config.publish || {}),
    branding: {
      enabled: true,
      watermarkPath: './assets/xarvionex-lockup.png',
      fontPath: './assets/fonts/SpaceGrotesk-SemiBold.ttf',
      opacity: 0.5,
      sizeRelative: 0.36,
      marginRelative: 0.035,
      strokeWidthRelative: 0.01,
      strokeOpacity: 0.5,
      deleteRawAfterUpload: true,
      deleteEditedAfterUpload: config.publish?.branding?.deleteEditedAfterUpload ?? config.publish?.branding?.deleteRawAfterUpload ?? true,
      ...(config.publish?.branding || {})
    }
  };
  // v1.13.0 uses a fixed single-line, bold lock-up rather than the older tiny raster text.
  if (needsWatermarkLockupMigration) {
    if (!config.publish.branding.watermarkPath || config.publish.branding.watermarkPath === './assets/xarvionex-watermark.png') config.publish.branding.watermarkPath = './assets/xarvionex-lockup.png';
    if (config.publish.branding.sizeRelative === 0.22) config.publish.branding.sizeRelative = 0.42;
  }
  // v1.20.0 separated the XARVIONEX symbol from live text typography.
  if (needsWatermarkTypographyMigration) {
    if (!config.publish.branding.fontPath) config.publish.branding.fontPath = './assets/fonts/InterDisplay-Bold.otf';
    if (config.publish.branding.sizeRelative === 0.42) config.publish.branding.sizeRelative = 0.36;
  }
  // v1.21.0 switches the default watermark to Space Grotesk SemiBold and circular icon framing.
  if (needsWatermarkCircleMigration) {
    if (!config.publish.branding.fontPath || config.publish.branding.fontPath === './assets/fonts/InterDisplay-Bold.otf') {
      config.publish.branding.fontPath = './assets/fonts/SpaceGrotesk-SemiBold.ttf';
    }
    if (config.publish.branding.strokeWidthRelative == null) config.publish.branding.strokeWidthRelative = 0.01;
  }
  // v1.22.0 fixes direct render entry points that bypassed CLI config migration.
  if (needsWatermarkPolishMigration) {
    const legacyFont = /^(?:interdisplay-bold|inter-display-bold)\.(?:otf|ttf)$/i;
    if (!config.publish.branding.fontPath || legacyFont.test(path.basename(config.publish.branding.fontPath))) {
      config.publish.branding.fontPath = './assets/fonts/SpaceGrotesk-SemiBold.ttf';
    }
    if (config.publish.branding.strokeOpacity == null) config.publish.branding.strokeOpacity = 0.5;
  }
  // v1.9.2 deletes both temporary video files only after upload success.
  if (needsAutoUploadMigration) {
    config.download.uploadAfterDownload = true;
    config.publish.confirmBeforeUpload = false;
  }
  validateConfig(config);
  if (needsAutoUploadMigration || needsBrandingMigration || needsCleanupMigration || needsCaptionMigration || needsDiscoveryMigration || needsSchedulerMigration || needsWatermarkLockupMigration || needsWatermarkTypographyMigration || needsWatermarkCircleMigration || needsWatermarkPolishMigration || needsHashtagSearchMigration || needsSavedReelsMigration || needsRelevanceMigration || needsPermissionMigration || needsVersionUpdate || hasLegacyTrackedUsername) saveConfig(config);
  return config;
}

function saveConfig(config) {
  validateConfig(config);
  assertProjectStoragePath(CONFIG_PATH, 'config/config.json');
  writeJsonAtomically(CONFIG_PATH, config);
}

function validateConfig(config) {
  if (!config || typeof config !== 'object') {
    throw new Error('Format konfigurasi harus berupa JSON object.');
  }
  if (typeof config.permission?.enabled !== 'boolean') throw new Error('permission.enabled harus boolean.');
  if (typeof config.permission?.auditFile !== 'string' || !config.permission.auditFile.trim()) throw new Error('permission.auditFile harus berupa path file audit yang valid.');
  if (typeof config.permission?.storeFile !== 'string' || !config.permission.storeFile.trim()) throw new Error('permission.storeFile harus berupa path file permission yang valid.');
  const allowedKinds = ['keyword', 'hashtag', 'username', 'url'];
  if (!allowedKinds.includes(config.target?.kind)) {
    throw new Error(`target.kind harus salah satu dari: ${allowedKinds.join(', ')}`);
  }
  if (!Number.isInteger(config.target?.maxResults) || config.target.maxResults < 1 || config.target.maxResults > 50) {
    throw new Error('target.maxResults harus berupa angka 1 sampai 50.');
  }
  if (!['auto', 'yt-dlp', 'gallery-dl'].includes(config.download?.provider)) {
    throw new Error('download.provider harus auto, yt-dlp, atau gallery-dl.');
  }
  if (!Number.isFinite(config.download?.maxFileSizeMB) || config.download.maxFileSizeMB <= 0) {
    throw new Error('download.maxFileSizeMB harus lebih besar dari 0.');
  }
  if (!Array.isArray(config.safety?.allowedHosts) || config.safety.allowedHosts.length === 0) {
    throw new Error('safety.allowedHosts harus berupa array domain yang diizinkan.');
  }
  if (typeof config.session?.enabled !== 'boolean' || typeof config.session.file !== 'string' || !config.session.file.trim()) {
    throw new Error('session.enabled harus boolean dan session.file harus berupa path yang valid.');
  }
  for (const key of ['autoRestore', 'useForDownloads', 'saveAfterRequests']) {
    if (typeof config.session[key] !== 'boolean') throw new Error(`session.${key} harus boolean.`);
  }
  if (!['duckduckgo', 'bing', 'google', 'links'].includes(config.search?.engine)) {
    throw new Error('search.engine harus duckduckgo, bing, google, atau links.');
  }
  if (!Number.isFinite(config.search?.timeoutMs) || config.search.timeoutMs < 1000) {
    throw new Error('search.timeoutMs minimal 1000 ms.');
  }
  if (typeof config.search.useAuthenticatedHashtagSearch !== 'boolean') throw new Error('search.useAuthenticatedHashtagSearch harus boolean.');
  if (!Number.isInteger(config.search.authenticatedHashtagDelayMs) || config.search.authenticatedHashtagDelayMs < 1000 || config.search.authenticatedHashtagDelayMs > 60000) throw new Error('search.authenticatedHashtagDelayMs harus 1000 sampai 60000 ms.');
  if (typeof config.discovery?.savedReels?.enabled !== 'boolean') throw new Error('discovery.savedReels.enabled harus boolean.');
  if (!Number.isInteger(config.discovery?.savedReels?.limit) || config.discovery.savedReels.limit < 1 || config.discovery.savedReels.limit > 50) throw new Error('discovery.savedReels.limit harus 1 sampai 50.');
  if (typeof config.discovery?.savedReels?.watchEnabled !== 'boolean') throw new Error('discovery.savedReels.watchEnabled harus boolean.');
  if (!Number.isInteger(config.discovery?.savedReels?.watchIntervalSeconds) || config.discovery.savedReels.watchIntervalSeconds < 30 || config.discovery.savedReels.watchIntervalSeconds > 900) throw new Error('discovery.savedReels.watchIntervalSeconds harus 30 sampai 900 detik.');
  if (typeof config.discovery?.savedReels?.watchStateFile !== 'string' || !config.discovery.savedReels.watchStateFile.trim()) throw new Error('discovery.savedReels.watchStateFile harus berupa path file yang valid.');
  if (typeof config.discovery?.relevance?.enabled !== 'boolean') throw new Error('discovery.relevance.enabled harus boolean.');
  if (!Array.isArray(config.discovery?.relevance?.keywords) || config.discovery.relevance.keywords.length > 100
    || config.discovery.relevance.keywords.some(value => typeof value !== 'string' || !value.trim() || value.length > 64)) {
    throw new Error('discovery.relevance.keywords harus berupa array maksimal 100 kata/frasa non-kosong (maksimal 64 karakter).');
  }
  if (!Number.isInteger(config.discovery?.relevance?.minMatches) || config.discovery.relevance.minMatches < 1 || config.discovery.relevance.minMatches > 5) {
    throw new Error('discovery.relevance.minMatches harus 1 sampai 5.');
  }
  if (!Array.isArray(config.download?.providerOrder) || config.download.providerOrder.length === 0) {
    throw new Error('download.providerOrder harus berisi minimal satu provider.');
  }
  if (!Number.isInteger(config.download?.maxFilesPerTarget) || config.download.maxFilesPerTarget < 1 || config.download.maxFilesPerTarget > 100) {
    throw new Error('download.maxFilesPerTarget harus berupa angka 1 sampai 100.');
  }
  if (!Number.isFinite(config.download?.timeoutMs) || config.download.timeoutMs < 1000) {
    throw new Error('download.timeoutMs minimal 1000 ms.');
  }
  if (typeof config.download?.uploadAfterDownload !== 'boolean') {
    throw new Error('download.uploadAfterDownload harus boolean.');
  }
  if (typeof config.publish?.enabled !== 'boolean' || typeof config.publish?.confirmBeforeUpload !== 'boolean') {
    throw new Error('publish.enabled dan publish.confirmBeforeUpload harus boolean.');
  }
  if (!Number.isFinite(config.publish?.maxFileSizeMB) || config.publish.maxFileSizeMB <= 0) {
    throw new Error('publish.maxFileSizeMB harus lebih besar dari 0.');
  }
  if (!Array.isArray(config.discovery?.hashtags) || config.discovery.hashtags.length === 0) throw new Error('discovery.hashtags harus berisi minimal satu hashtag.');
  if (!Number.isInteger(config.discovery?.maxAgeDays) || config.discovery.maxAgeDays < 1 || config.discovery.maxAgeDays > 90) throw new Error('discovery.maxAgeDays harus 1 sampai 90.');
  if (!Number.isInteger(config.discovery?.maxPerRun) || config.discovery.maxPerRun < 1 || config.discovery.maxPerRun > 10) throw new Error('discovery.maxPerRun harus 1 sampai 10.');
  if (typeof config.scheduler?.enabled !== 'boolean') throw new Error('scheduler.enabled harus boolean.');
  if (typeof config.scheduler?.timeZone !== 'string' || !config.scheduler.timeZone.trim()) throw new Error('scheduler.timeZone harus berupa zona waktu IANA.');
  try { new Intl.DateTimeFormat('en', { timeZone: config.scheduler.timeZone }); } catch { throw new Error(`Zona waktu tidak valid: ${config.scheduler.timeZone}`); }
  if (!Array.isArray(config.scheduler?.slots) || config.scheduler.slots.length !== 3) throw new Error('scheduler.slots harus berisi tepat tiga slot posting per hari.');
  if (!Number.isInteger(config.scheduler?.windowMinutes) || config.scheduler.windowMinutes < 1 || config.scheduler.windowMinutes > 240) throw new Error('scheduler.windowMinutes harus 1 sampai 240.');
  if (!Number.isInteger(config.scheduler?.scanIntervalMinutes) || config.scheduler.scanIntervalMinutes < 1 || config.scheduler.scanIntervalMinutes > 1440) throw new Error('scheduler.scanIntervalMinutes harus 1 sampai 1440.');
  if (!Number.isInteger(config.scheduler?.pollIntervalSeconds) || config.scheduler.pollIntervalSeconds < 5 || config.scheduler.pollIntervalSeconds > 3600) throw new Error('scheduler.pollIntervalSeconds harus 5 sampai 3600.');
  if (!Number.isInteger(config.scheduler?.maxRetries) || config.scheduler.maxRetries < 0 || config.scheduler.maxRetries > 20) throw new Error('scheduler.maxRetries harus 0 sampai 20.');
  for (const field of ['queueFile', 'lockFile']) if (typeof config.scheduler[field] !== 'string' || !config.scheduler[field].trim()) throw new Error(`scheduler.${field} harus berupa path.`);
  for (const slot of config.scheduler.slots) if (typeof slot !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(slot)) throw new Error(`Slot jadwal tidak valid: ${slot}`);
  if (new Set(config.scheduler.slots).size !== 3) throw new Error('scheduler.slots harus berisi tiga waktu yang berbeda.');
  const slotMinutes = config.scheduler.slots.map(value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3))).sort((a, b) => a - b);
  const smallestGap = Math.min(slotMinutes[1] - slotMinutes[0], slotMinutes[2] - slotMinutes[1], 1440 - slotMinutes[2] + slotMinutes[0]);
  if (config.scheduler.windowMinutes > smallestGap) throw new Error(`scheduler.windowMinutes (${config.scheduler.windowMinutes}) tidak boleh melebihi jarak slot terdekat (${smallestGap} menit), agar jendela tidak tumpang tindih.`);
  if (typeof config.publish?.preserveSourceCaption !== 'boolean') {
    throw new Error('publish.preserveSourceCaption harus boolean.');
  }
  if (typeof config.publish?.autoConvertMp4 !== 'boolean') {
    throw new Error('publish.autoConvertMp4 harus boolean.');
  }
  if (!Number.isFinite(config.publish?.coverFrameSecond) || config.publish.coverFrameSecond < 0) {
    throw new Error('publish.coverFrameSecond harus berupa angka 0 atau lebih.');
  }
  if (!['feed', 'reel'].includes(config.publish?.mediaType)) {
    throw new Error('publish.mediaType harus feed atau reel.');
  }
  if (!Number.isInteger(config.publish?.uploadTimeoutMs) || config.publish.uploadTimeoutMs < 60000 || config.publish.uploadTimeoutMs > 3600000) {
    throw new Error('publish.uploadTimeoutMs harus 60000 sampai 3600000 ms.');
  }
  const branding = config.publish?.branding;
  if (!branding || typeof branding.enabled !== 'boolean' || typeof branding.deleteRawAfterUpload !== 'boolean' || typeof branding.deleteEditedAfterUpload !== 'boolean') {
    throw new Error('publish.branding.enabled, deleteRawAfterUpload, dan deleteEditedAfterUpload harus boolean.');
  }
  if (typeof branding.watermarkPath !== 'string' || !branding.watermarkPath.trim()) {
    throw new Error('publish.branding.watermarkPath harus berupa path aset watermark.');
  }
  if (typeof branding.fontPath !== 'string' || !branding.fontPath.trim()) {
    throw new Error('publish.branding.fontPath harus berupa path font watermark.');
  }
  if (!Number.isFinite(branding.opacity) || branding.opacity < 0 || branding.opacity > 1) {
    throw new Error('publish.branding.opacity harus berada pada rentang 0 sampai 1.');
  }
  if (!Number.isFinite(branding.sizeRelative) || branding.sizeRelative < 0.2 || branding.sizeRelative > 0.65) {
    throw new Error('publish.branding.sizeRelative harus berada pada rentang 0.20 sampai 0.65 agar lock-up logo dan teks tetap satu baris serta terbaca.');
  }
  if (!Number.isFinite(branding.marginRelative) || branding.marginRelative < 0.005 || branding.marginRelative > 0.2) {
    throw new Error('publish.branding.marginRelative harus berada pada rentang 0.005 sampai 0.2.');
  }
  if (!Number.isFinite(branding.strokeOpacity ?? 0.5) || (branding.strokeOpacity ?? 0.5) < 0 || (branding.strokeOpacity ?? 0.5) > 1) {
    throw new Error('publish.branding.strokeOpacity harus berada pada rentang 0 sampai 1.');
  }
}

function resolveFromRoot(value) {
  return path.isAbsolute(value) ? value : path.resolve(ROOT, value);
}

function assertProjectStoragePath(file, label) {
  const absolute = path.resolve(file);
  const rootPrefix = `${path.resolve(ROOT)}${path.sep}`;
  if (!absolute.startsWith(rootPrefix)) throw new Error(`${label} harus berada di dalam direktori proyek.`);
  let ancestor = path.dirname(absolute);
  while (!fs.existsSync(ancestor) && ancestor !== path.dirname(ancestor)) ancestor = path.dirname(ancestor);
  const realAncestor = fs.realpathSync(ancestor);
  if (realAncestor !== ROOT && !realAncestor.startsWith(rootPrefix)) throw new Error(`${label} mengarah ke luar direktori proyek melalui symlink.`);
  if (fs.existsSync(absolute)) {
    if (fs.lstatSync(absolute).isSymbolicLink()) throw new Error(`${label} tidak boleh berupa symlink.`);
    const realFile = fs.realpathSync(absolute);
    if (!realFile.startsWith(rootPrefix)) throw new Error(`${label} mengarah ke luar direktori proyek.`);
  }
  return absolute;
}

function writeJsonAtomically(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try { fs.chmodSync(path.dirname(file), 0o700); } catch { /* Some platforms do not support POSIX directory modes. */ }
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  let descriptor;
  try {
    descriptor = fs.openSync(temp, 'wx', 0o600);
    fs.writeFileSync(descriptor, `${JSON.stringify(value, null, 2)}\n`);
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temp, file);
    try {
      const directoryFd = fs.openSync(path.dirname(file), 'r');
      fs.fsyncSync(directoryFd);
      fs.closeSync(directoryFd);
    } catch { /* Directory fsync is not supported on every platform. */ }
  } catch (error) {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

function resolveQueuedMediaPath(value, config) {
  if (typeof value !== 'string' || !value.trim() || path.isAbsolute(value) || value.includes('\\') || value.includes('\0')) {
    throw new Error('Path media antrean tidak aman. Hanya path relatif di dalam direktori proyek yang diizinkan.');
  }
  const resolved = path.resolve(ROOT, value);
  const rootPrefix = `${path.resolve(ROOT)}${path.sep}`;
  if (!resolved.startsWith(rootPrefix)) throw new Error(`Path media antrean keluar dari direktori proyek: ${value}`);
  const mediaRoot = path.resolve(ROOT, config.download.directory);
  const mediaPrefix = `${mediaRoot}${path.sep}`;
  if (!mediaRoot.startsWith(rootPrefix) || !resolved.startsWith(mediaPrefix)) {
    throw new Error(`Path media harus berada di dalam download.directory (${config.download.directory}): ${value}`);
  }
  let mediaAncestor = mediaRoot;
  while (!fs.existsSync(mediaAncestor) && mediaAncestor !== path.dirname(mediaAncestor)) mediaAncestor = path.dirname(mediaAncestor);
  const realMediaAncestor = fs.realpathSync(mediaAncestor);
  if (!realMediaAncestor.startsWith(rootPrefix) && realMediaAncestor !== path.resolve(ROOT)) {
    throw new Error(`download.directory mengarah ke luar proyek melalui symlink: ${config.download.directory}`);
  }
  if (fs.existsSync(mediaRoot)) {
    const realMediaRoot = fs.realpathSync(mediaRoot);
    if (!realMediaRoot.startsWith(rootPrefix)) throw new Error(`download.directory mengarah ke luar proyek melalui symlink: ${config.download.directory}`);
    let targetAncestor = resolved;
    while (!fs.existsSync(targetAncestor) && targetAncestor !== path.dirname(targetAncestor)) targetAncestor = path.dirname(targetAncestor);
    const realTargetAncestor = fs.realpathSync(targetAncestor);
    if (realTargetAncestor !== realMediaRoot && !realTargetAncestor.startsWith(`${realMediaRoot}${path.sep}`)) {
      throw new Error(`Path media antrean melewati symlink keluar dari download.directory: ${value}`);
    }
    if (fs.existsSync(resolved)) {
      if (fs.lstatSync(resolved).isSymbolicLink()) throw new Error(`File media tidak boleh berupa symlink: ${value}`);
      const real = fs.realpathSync(resolved);
      if (!real.startsWith(`${realMediaRoot}${path.sep}`)) throw new Error(`Path media antrean mengarah ke luar download.directory melalui symlink: ${value}`);
    }
  }
  return resolved;
}

function normalizeUrl(raw, config) {
  return normalizeInstagramUrl(raw, config.safety.allowedHosts);
}

function getSearchQuery(kind, value, contentType) {
  const clean = value.trim().replace(/^#/, '').replace(/^@/, '');
  if (!clean) throw new Error('Target pencarian masih kosong. Isi target.value di config/config.json atau berikan query.');

  if (kind === 'username') return `site:instagram.com/${clean} Instagram`;
  if (kind === 'hashtag') return `site:instagram.com ${clean} hashtag Instagram`;

  const typeFilters = {
    reel: 'site:instagram.com/reel/',
    post: 'site:instagram.com/p/',
    profile: 'site:instagram.com',
    all: 'site:instagram.com'
  };
  const filter = typeFilters[contentType] || typeFilters.all;
  return `${filter} ${clean} Instagram`;
}

function unwrapSearchUrl(href) {
  try {
    const url = new URL(href, 'https://html.duckduckgo.com');
    for (const key of ['uddg', 'url', 'q']) {
      const target = url.searchParams.get(key);
      if (target && /^https:\/\/(?:www\.)?instagram\.com\//i.test(target)) return target;
    }
    const bingTarget = url.searchParams.get('u');
    if (bingTarget?.startsWith('a1')) {
      const encoded = bingTarget.slice(2).replace(/-/g, '+').replace(/_/g, '/');
      const decoded = Buffer.from(encoded, 'base64').toString('utf8');
      if (/^https:\/\/(?:www\.)?instagram\.com\//i.test(decoded)) return decoded;
    }
    return url.toString();
  } catch {
    return href;
  }
}

function isInstagramContentUrl(raw, config) {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const allowed = config.safety.allowedHosts.map(item => item.toLowerCase().replace(/^www\./, ''));
    if (!allowed.includes(host)) return false;
    return /^\/(reel|reels|p|tv)\/[A-Za-z0-9_-]+\/?$/i.test(url.pathname)
      || /^\/[A-Za-z0-9._]{1,30}\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

function matchesSearchContentType(raw, contentType = 'all') {
  if (contentType === 'all') return true;
  try {
    const pathname = new URL(raw).pathname;
    if (contentType === 'reel') return /^\/(reel|reels)\/[A-Za-z0-9_-]+\/?$/i.test(pathname);
    if (contentType === 'post') return /^\/(p|tv)\/[A-Za-z0-9_-]+\/?$/i.test(pathname);
    if (contentType === 'profile') return /^\/[A-Za-z0-9._]{1,30}\/?$/.test(pathname);
    return false;
  } catch {
    return false;
  }
}

async function fetchSearchHtml(endpoint, config, providerName) {
  try {
    const response = await fetch(endpoint, {
      headers: {
        'user-agent': config.search.userAgent,
        'accept': 'text/html,application/xhtml+xml',
        'accept-language': 'id-ID,id;q=0.9,en;q=0.8'
      },
      signal: AbortSignal.timeout(config.search.timeoutMs)
    });
    if (!response.ok) {
      const error = new Error(`${providerName} HTTP ${response.status}`);
      error.code = `HTTP_${response.status}`;
      error.statusCode = response.status;
      throw error;
    }
    return await response.text();
  } catch (fetchError) {
    if (!(await commandExists('curl'))) throw fetchError;
    try {
      const timeoutSeconds = Math.max(5, Math.ceil(config.search.timeoutMs / 1000));
      const { stdout } = await execFile('curl', [
        '--fail', '--silent', '--show-error', '--location',
        '--max-time', String(timeoutSeconds),
        '--user-agent', config.search.userAgent,
        '--header', 'accept: text/html,application/xhtml+xml',
        '--header', 'accept-language: id-ID,id;q=0.9,en;q=0.8',
        endpoint.toString()
      ], {
        timeout: config.search.timeoutMs + 5000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true
      });
      if (!stdout) throw new Error('curl returned an empty response');
      return stdout;
    } catch (curlError) {
      const network = summarizeFetchError(fetchError);
      const fallback = summarizeFetchError(curlError);
      const combined = new Error(`${providerName} unavailable (fetch ${network}; curl ${fallback})`, { cause: fetchError });
      combined.code = fetchError?.cause?.code || fetchError?.code || curlError?.cause?.code || curlError?.code || 'NETWORK_ERROR';
      throw combined;
    }
  }
}

async function searchDuckDuckGo(query, config, contentType = 'all') {
  const endpoints = buildDuckDuckGoEndpoints(query);
  const failures = [];
  const errors = [];
  let receivedHtml = false;

  for (const [index, endpoint] of endpoints.entries()) {
    if (index > 0) await new Promise(resolve => setTimeout(resolve, config.search.requestDelayMs));
    try {
      const html = await fetchSearchHtml(endpoint, config, 'DuckDuckGo');
      receivedHtml = true;
      const extracted = extractDuckDuckGoResultLinks(html);
      const results = [];
      const seen = new Set();

      for (const item of extracted) {
        const href = item.url;
        if (!isInstagramContentUrl(href, config) || !matchesSearchContentType(href, contentType)) continue;
        let normalized;
        try { normalized = normalizeUrl(href, config); } catch { continue; }
        if (seen.has(normalized)) continue;
        seen.add(normalized);
        results.push({ title: item.title || normalized, url: normalized, snippet: item.snippet || '' });
      }

      if (results.length) return results.slice(0, config.target.maxResults);
      failures.push(`${endpoint.hostname}: no extractable results`);
    } catch (error) {
      errors.push(error);
      failures.push(`${endpoint.hostname}: ${summarizeFetchError(error)}`);
    }
  }

  const failure = new Error(`DuckDuckGo endpoints exhausted (${failures.join("; ")})`);
  failure.code = receivedHtml
    ? 'NO_EXTRACTABLE_RESULTS'
    : (errors.map(summarizeFetchError).find(code => code !== 'NETWORK_ERROR') || 'NETWORK_ERROR');
  throw failure;
}

function extractGenericSearchResults(document, config, contentType, seen = new Set()) {
  const results = [];
  for (const anchor of findElements(document, node => node.name === 'a')) {
    const href = unwrapSearchUrl(anchor.attribs?.href || '');
    if (!href || !isInstagramContentUrl(href, config) || !matchesSearchContentType(href, contentType)) continue;
    let normalized;
    try { normalized = normalizeUrl(href, config); } catch { continue; }
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    const snippetNode = closestElement(anchor, node => node.name === 'li' || node.name === 'tr' || hasClass(node, 'b_algo') || hasClass(node, 'MjjYud'));
    const snippet = snippetNode && findFirst(snippetNode, node => hasClass(node, 'b_caption') || hasClass(node, 'VwiC3b'));
    results.push({ title: textContent(anchor).trim() || normalized, url: normalized, snippet: textContent(snippet).trim() });
  }
  return results.slice(0, config.target.maxResults);
}
async function searchBing(query, config, contentType = 'all') {
  const endpoint = new URL('https://www.bing.com/search');
  endpoint.searchParams.set('q', query);
  const document = parseSearchHtml(await fetchSearchHtml(endpoint, config, 'Bing'));
  const results = [];
  const seen = new Set();
  for (const element of findElements(document, node => node.name === 'li' && hasClass(node, 'b_algo'))) {
    const heading = findFirst(element, node => node.name === 'h2');
    const anchor = heading && findFirst(heading, node => node.name === 'a');
    const href = unwrapSearchUrl(anchor?.attribs?.href || '');
    if (!href || !isInstagramContentUrl(href, config) || !matchesSearchContentType(href, contentType)) continue;
    let normalized;
    try { normalized = normalizeUrl(href, config); } catch { continue; }
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    const caption = findFirst(element, node => hasClass(node, 'b_caption'));
    const snippetNode = caption && findFirst(caption, node => node.name === 'p');
    results.push({ title: textContent(anchor).trim() || normalized, url: normalized, snippet: textContent(snippetNode).trim() });
  }
  if (!results.length) results.push(...extractGenericSearchResults(document, config, contentType, seen));
  return results.slice(0, config.target.maxResults);
}

async function searchGoogle(query, config, contentType = 'all') {
  const endpoint = new URL('https://www.google.com/search');
  endpoint.searchParams.set('q', query);
  endpoint.searchParams.set('num', String(Math.min(30, config.target.maxResults * 2)));
  const document = parseSearchHtml(await fetchSearchHtml(endpoint, config, 'Google'));
  const results = [];
  const seen = new Set();
  for (const anchor of findElements(document, node => node.name === 'a')) {
    const heading = findFirst(anchor, node => node.name === 'h3');
    if (!heading) continue;
    const href = unwrapSearchUrl(anchor.attribs?.href || '');
    if (!href || !isInstagramContentUrl(href, config) || !matchesSearchContentType(href, contentType)) continue;
    let normalized;
    try { normalized = normalizeUrl(href, config); } catch { continue; }
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    const container = closestElement(anchor, node => node.name === 'div' && hasClass(node, 'MjjYud'));
    const snippetNode = container && findFirst(container, node => hasClass(node, 'VwiC3b'));
    results.push({ title: textContent(heading).trim() || normalized, url: normalized, snippet: textContent(snippetNode).trim() });
  }
  if (!results.length) results.push(...extractGenericSearchResults(document, config, contentType, seen));
  return results.slice(0, config.target.maxResults);
}

async function searchPublicWeb(query, config, contentType = 'all') {
  const providerOrder = {
    duckduckgo: ['duckduckgo', 'bing', 'google'],
    bing: ['bing', 'duckduckgo', 'google'],
    google: ['google', 'bing', 'duckduckgo']
  };
  const providers = config.search.engine === 'links' ? [] : (providerOrder[config.search.engine] || providerOrder.duckduckgo);
  const failures = [];
  const attempts = [];
  for (const provider of providers) {
    try {
      await new Promise(resolve => setTimeout(resolve, config.search.requestDelayMs));
      const results = provider === 'duckduckgo'
        ? await searchDuckDuckGo(query, config, contentType)
        : provider === 'bing'
          ? await searchBing(query, config, contentType)
          : await searchGoogle(query, config, contentType);
      if (results.length) {
        attempts.push({ provider, status: 'found', code: 'OK', resultCount: results.length });
        return { status: 'found', results, provider, failures, attempts };
      }
      attempts.push({ provider, status: 'no_extractable_results', code: 'NO_EXTRACTABLE_RESULTS', resultCount: 0 });
      failures.push(`${provider}: no Instagram URLs could be extracted (NO_EXTRACTABLE_RESULTS)`);
    } catch (error) {
      const classification = classifySearchError(error);
      const detail = error?.message && /endpoints exhausted|unavailable/i.test(error.message)
        ? safeConsoleText(error.message, 400)
        : summarizeFetchError(error);
      attempts.push({ provider, status: classification.status, code: classification.code, detail });
      failures.push(`${provider}: ${detail} [${classification.status.toUpperCase()}]`);
    }
  }
  return { status: summarizeSearchAttempts(attempts), results: [], provider: null, failures, attempts };
}

function buildSearchLinks(query, config) {
  const encoded = encodeURIComponent(query);
  return [
    `DuckDuckGo: https://html.duckduckgo.com/html/?q=${encoded}`,
    `Google: https://www.google.com/search?q=${encoded}`,
    `Instagram: https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(query)}`
  ];
}

async function searchTarget(kind, value, contentType, config) {
  const query = getSearchQuery(kind, value, contentType);
  print(`\n[SEARCH] Engine: ${config.search.engine}`);
  print(`[SEARCH] Query: ${query}`);

  if (kind === 'username' && config.search.useAuthenticatedUserSearch) {
    try {
      const profiles = await searchInstagramUsers(value, config, ROOT);
      if (profiles?.length) {
        print(`\n[SESSION SEARCH] Ditemukan ${profiles.length} profil melalui sesi Instagram:\n`);
        profiles.forEach((profile, index) => {
          print(`${index + 1}. @${profile.username}${profile.fullName ? ` — ${profile.fullName}` : ''}`);
          print(`   ${profile.isPrivate ? 'Private' : 'Public'}${profile.followers === null ? '' : ` · ${profile.followers} followers`}`);
          print(`   ${profile.profileUrl}\n`);
        });
        return [];
      }
    } catch (error) {
      print(`[WARN] Pencarian akun via sesi tidak tersedia: ${error.message}`);
    }
  }

  const searchResult = await searchPublicWeb(query, config, contentType);
  const results = searchResult.results;
  if (searchResult.provider) print(`[SEARCH] Sumber hasil: ${searchResult.provider}`);

  if (results.length === 0) {
    const statusLabel = String(searchResult.status || 'source_unavailable').toUpperCase();
    print(`\n[WARN] Pencarian publik berakhir dengan status ${statusLabel}. Tautan pencarian langsung tersedia di bawah.`);
    for (const attempt of searchResult.attempts || []) {
      print(`[SEARCH SOURCE] ${attempt.provider}: ${attempt.status.toUpperCase()}${attempt.code ? ` · ${attempt.code}` : ''}${attempt.resultCount != null ? ` · ${attempt.resultCount} hasil` : ''}${attempt.detail ? ` · ${safeConsoleText(attempt.detail, 220)}` : ''}`);
    }
    if (searchResult.failures.length) print(`[DIAGNOSTIC] ${searchResult.failures.join(' | ')}`);
    buildSearchLinks(query, config).forEach(print);
    return [];
  }

  print(`\nDitemukan ${results.length} hasil:\n`);
  results.forEach((item, index) => {
    print(`${index + 1}. ${item.title}`);
    print(`   ${item.url}`);
    if (item.snippet) print(`   ${item.snippet.replace(/\s+/g, ' ').slice(0, 220)}`);
    print('');
  });

  return results;
}

async function inspectCandidateVideo(url, hashtag, config) {
  if (!isInstagramReelUrl(url)) return null;
  try {
    const { stdout } = await execFile('yt-dlp', ['--dump-single-json', '--no-warnings', '--skip-download', '--no-playlist', url], {
      timeout: config.download.timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true
    });
    const info = JSON.parse(stdout);
    const hasVideo = Array.isArray(info.formats)
      ? info.formats.some(format => format.vcodec && format.vcodec !== 'none')
      : Boolean(info.width && info.height && info.duration);
    if (!hasVideo || info.is_live || info.was_live) return null;
    const timestamp = Number(info.timestamp || info.release_timestamp || (info.upload_date ? Date.parse(`${info.upload_date.slice(0, 4)}-${info.upload_date.slice(4, 6)}-${info.upload_date.slice(6, 8)}T00:00:00Z`) / 1000 : 0));
    if (!timestamp) return null;
    return {
      url,
      hashtag,
      title: info.title || info.description?.slice(0, 100) || 'Instagram Reel',
      caption: String(info.description || ''),
      source: 'hashtag',
      timestamp,
      viewCount: Number(info.view_count || 0),
      likeCount: Number(info.like_count || 0),
      commentCount: Number(info.comment_count || 0),
      isVideo: true
    };
  } catch (error) {
    print(`[SKIP] Metadata video tidak dapat diverifikasi (${url}): ${error.message}`);
    return null;
  }
}

function refreshPermissionGateState(config) {
  let latest;
  try {
    const configPath = assertProjectStoragePath(CONFIG_PATH, 'config.path');
    const stat = fs.lstatSync(configPath);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('config harus berupa file biasa.');
    latest = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (error) {
    throw new Error('Tidak dapat membaca ulang status Permission Gate dari config: ' + error.message);
  }
  const enabled = latest?.permission?.enabled;
  if (enabled !== undefined && typeof enabled !== 'boolean') throw new Error('permission.enabled pada config terbaru harus boolean.');
  config.permission.enabled = enabled === undefined ? true : enabled;
  return isPermissionGateEnabled(config);
}

function getPermissionAuditFile(config) {
  return assertProjectStoragePath(resolveFromRoot(config.permission.auditFile), 'permission.auditFile');
}

function appendPermissionAudit(config, event, operation, url = null, reason = '') {
  const file = getPermissionAuditFile(config);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const record = { timestamp: new Date().toISOString(), event, operation, url: normalizePermissionUrl(url), reason };
  const descriptor = fs.openSync(file, 'a', 0o600);
  try { fs.writeSync(descriptor, JSON.stringify(record) + '\n'); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
  return file;
}

function assertVideoPermissionForUse(config, rawUrl, operation) {
  const url = normalizePermissionUrl(rawUrl);
  if (!url) return { approved: true, skipped: true, reason: 'not_a_supported_reel' };
  if (!refreshPermissionGateState(config)) {
    appendPermissionAudit(config, 'bypassed', operation, url, 'permission.enabled=false');
    print('[PERMISSION BYPASS] ' + operation + ': ' + url + ' · owner override aktif; tercatat di audit lokal.');
    return { approved: true, bypassed: true, reason: 'permission_gate_disabled', url };
  }
  const permission = findVideoPermission(loadPermissionStore(config).data.records, url);
  if (!permission.approved) throw new Error('Izin penggunaan Reel tidak valid: ' + permission.reason + '. Operasi ' + operation + ' dibatalkan.');
  print('[PERMISSION] ' + operation + ': izin valid (' + permission.reason + ').');
  return permission;
}

function loadPermissionStore(config) {
  const file = assertProjectStoragePath(resolveFromRoot(config.permission.storeFile), 'permission.storeFile');
  if (!fs.existsSync(file)) return { file, data: { schemaVersion: 1, records: [] } };
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { throw new Error(`Permission store rusak/tidak dapat dibaca. Autopilot dihentikan: ${error.message}`); }
  return { file, data: validatePermissionStore(parsed) };
}

function savePermissionStore(store) {
  store.data = validatePermissionStore(store.data);
  fs.mkdirSync(path.dirname(store.file), { recursive: true });
  writeJsonAtomically(store.file, store.data);
}

function handlePermissionCommand(args, config) {
  const action = args[0] || 'status';
  if (['enable', 'on', 'disable', 'off'].includes(action)) {
    if (args.length !== 1) throw new Error('Gunakan: permission enable | permission disable tanpa argumen tambahan.');
    const enabled = action === 'enable' || action === 'on';
    config.permission.enabled = enabled;
    getPermissionAuditFile(config);
    saveConfig(config);
    const auditFile = appendPermissionAudit(config, enabled ? 'gate_enabled' : 'gate_disabled', 'permission ' + action, null, enabled ? 'explicitly_enabled' : 'debug_bypass_enabled');
    if (enabled) print('[PERMISSION GATE] ENABLED. Pemeriksaan izin per Reel kembali diwajibkan.');
    else {
      print('[PERMISSION GATE] DISABLED — DEBUG BYPASS AKTIF.');
      print('[WARNING] Pemeriksaan izin per Reel dan konfirmasi antrean Autopilot akan dilewati. Gunakan hanya untuk konten milik sendiri atau yang sudah mendapat izin publikasi.');
      print('[PERMISSION BYPASS] Semua workflow CLI melewati pemeriksaan izin per-Reel dan approval milik Gate; setiap bypass dicatat ke audit lokal.');
      print('[NOTICE] Gate OFF juga melewati pemeriksaan izin pada direct download dan auto-upload; publish.enabled, konfigurasi upload, validasi media, serta konfirmasi upload yang terpisah tetap berlaku.');
    }
    print('[AUDIT] ' + path.relative(ROOT, auditFile));
    return;
  }
  if (action === 'status' || action === 'list') {
    const enabled = refreshPermissionGateState(config);
    const store = loadPermissionStore(config);
    print('[PERMISSION GATE] ' + (enabled ? 'ENABLED' : 'DISABLED — DEBUG BYPASS'));
    print('[PERMISSION] ' + store.data.records.length + ' catatan izin video.');
    print('[AUDIT] ' + path.relative(ROOT, getPermissionAuditFile(config)));
    if (!enabled) print('[WARNING] Seluruh pemeriksaan izin dan approval milik Permission Gate dilewati di semua workflow CLI; setiap bypass dicatat.');
    for (const item of store.data.records) {
      const result = findVideoPermission(store.data.records, item.url);
      print(item.status.toUpperCase().padEnd(9) + ' ' + item.url + ' · ' + result.reason);
    }
    return;
  }
  const store = loadPermissionStore(config);
  if (action === 'approve') {
    const url = normalizePermissionUrl(args[1]);
    const evidenceIndex = args.indexOf('--evidence');
    const byIndex = args.indexOf('--by');
    const evidence = evidenceIndex >= 0 ? args[evidenceIndex + 1] : '';
    const approvedBy = byIndex >= 0 ? args[byIndex + 1] : '';
    if (!url || !evidence || !approvedBy) throw new Error('Gunakan: node src/cli.js permission approve <reel-url> --evidence <referensi-bukti-izin> --by <owner-id>');
    const record = { url, status: 'approved', evidence: String(evidence).trim(), approvedBy: String(approvedBy).trim(), scopes: ['download', 'edit', 'watermark', 'repost'], approvedAt: new Date().toISOString(), expiresAt: null };
    const existing = store.data.records.findIndex(item => normalizePermissionUrl(item.url) === url);
    if (existing >= 0) store.data.records[existing] = record; else store.data.records.push(record);
    savePermissionStore(store);
    print('[PERMISSION] Izin video dicatat berdasarkan attestasi owner. Pastikan referensi bukti benar-benar berisi persetujuan yang mencakup download, edit, watermark, dan repost.');
    return;
  }
  if (action === 'revoke' || action === 'reject') {
    const url = normalizePermissionUrl(args[1]);
    if (!url) throw new Error('Gunakan: node src/cli.js permission revoke <reel-url>');
    const record = store.data.records.find(item => normalizePermissionUrl(item.url) === url);
    if (!record) throw new Error('Catatan izin video tidak ditemukan.');
    record.status = action === 'revoke' ? 'revoked' : 'rejected';
    record.updatedAt = new Date().toISOString();
    savePermissionStore(store);
    print('[PERMISSION] Izin ' + (action === 'revoke' ? 'dicabut.' : 'ditolak.'));
    return;
  }
  throw new Error('Gunakan: permission status | permission enable | permission disable | permission approve <reel-url> --evidence <ref> --by <owner> | permission revoke <reel-url>');
}

function loadDiscoveryHistory(config) {
  const file = assertProjectStoragePath(resolveFromRoot(config.discovery.historyFile), 'discovery.historyFile');
  if (!fs.existsSync(file)) return { file, data: { uploaded: [] } };
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { throw new Error(`Riwayat discovery rusak/tidak dapat dibaca (${file}). Autopilot dihentikan agar URL lama tidak diproses ulang. Perbaiki atau pulihkan file secara manual. Detail: ${error.message}`); }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.uploaded)
    || parsed.uploaded.length > 20000
    || parsed.uploaded.some(url => { try { const parsedUrl = new URL(url); return typeof url !== 'string' || parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password || parsedUrl.port || parsedUrl.search || parsedUrl.hash || !isInstagramReelUrl(url); } catch { return true; } })) {
    throw new Error(`Struktur riwayat discovery tidak valid (${file}). Autopilot dihentikan demi mencegah pemrosesan ulang.`);
  }
  parsed.uploaded = [...new Set(parsed.uploaded)];
  return { file, data: parsed };
}

function saveDiscoveryHistory(history) {
  fs.mkdirSync(path.dirname(history.file), { recursive: true });
  const uploaded = [...new Set(history.data.uploaded || [])].slice(-20000);
  assertProjectStoragePath(history.file, 'discovery.historyFile');
  writeJsonAtomically(history.file, { uploaded, updatedAt: new Date().toISOString() });
}

function loadPreparationState(config) {
  const relative = config.scheduler.preparationStateFile || './data/preparation-cycles.json';
  const file = assertProjectStoragePath(resolveFromRoot(relative), 'scheduler.preparationStateFile');
  if (!fs.existsSync(file)) return { file, data: createPreparationState() };
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    throw new Error(`Preparation state rusak/tidak dapat dibaca (${file}); file tidak dihapus. Autopilot dihentikan agar slot tidak diproses berulang. Detail: ${error.message}`);
  }
  try { return { file, data: validatePreparationState(parsed) }; }
  catch (error) { throw new Error(`Preparation state tidak valid (${file}); file tidak diubah. Detail: ${error.message}`); }
}

function savePreparationState(preparation) {
  assertProjectStoragePath(preparation.file, 'scheduler.preparationStateFile');
  writeJsonAtomically(preparation.file, preparation.data);
}

function reconcileAndMigrateQueue(queue, history, config, phase = 'runtime') {
  const priorHistory = [...(history.data.uploaded || [])];
  const reconciled = reconcilePublishingQueue(queue.data.jobs, priorHistory);
  queue.data.jobs = reconciled.jobs;
  history.data.uploaded = reconciled.uploadedUrls;
  if (reconciled.changed) savePublishingQueue(queue, config);
  if (history.data.uploaded.length !== priorHistory.length
    || history.data.uploaded.some((url, index) => url !== priorHistory[index])) {
    saveDiscoveryHistory(history);
  }
  const migrated = migrateLegacyBacklogJobs(queue.data.jobs, {
    windowMinutes: config.scheduler.windowMinutes
  });
  if (migrated.migrated) savePublishingQueue(queue, config);
  if (reconciled.publishedFromHistory || reconciled.restoredHistoryFromQueue
    || reconciled.unresolvedAmbiguous || migrated.migrated) {
    print(`[QUEUE RECONCILIATION] phase=${phase} history→published=${reconciled.publishedFromHistory} queue→history=${reconciled.restoredHistoryFromQueue} ambiguous-held=${reconciled.unresolvedAmbiguous} legacy-backlog-migrated=${migrated.migrated}.`);
  }
  return { reconciliation: reconciled, migrated: migrated.migrated };
}

function loadSavedReelsWatchState(config) {
  const file = assertProjectStoragePath(resolveFromRoot(config.discovery.savedReels.watchStateFile), 'discovery.savedReels.watchStateFile');
  if (!fs.existsSync(file)) return { file, data: createSavedReelsWatchState() };
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    throw new Error(`Saved Reels watcher state rusak/tidak dapat dibaca (${file}); file tidak dihapus. Periksa atau pulihkan secara manual. Detail: ${error.message}`);
  }
  try { return { file, data: validateSavedReelsWatchState(parsed) }; }
  catch (error) { throw new Error(`Saved Reels watcher state tidak valid (${file}); file tidak diubah. Detail: ${error.message}`); }
}

function saveSavedReelsWatchState(watcher) {
  fs.mkdirSync(path.dirname(watcher.file), { recursive: true, mode: 0o700 });
  assertProjectStoragePath(watcher.file, 'discovery.savedReels.watchStateFile');
  writeJsonAtomically(watcher.file, watcher.data);
}

function loadPublishingQueue(config) {
  const file = assertProjectStoragePath(resolveFromRoot(config.scheduler.queueFile), 'scheduler.queueFile');
  if (!fs.existsSync(file)) return { file, data: { schemaVersion: 2, jobs: [], updatedAt: null } };
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { throw new Error(`Antrean publikasi rusak/tidak dapat dibaca (${file}). Autopilot dihentikan dan file tidak dihapus. Pulihkan antrean secara manual sebelum melanjutkan. Detail: ${error.message}`); }
  const data = validatePublishingQueue(parsed, { windowMinutes: config.scheduler.windowMinutes, slots: config.scheduler.slots });
  for (const job of data.jobs) {
    for (const field of ['rawFile', 'editedFile']) resolveQueuedMediaPath(job[field], config);
  }
  return { file, data };
}

function savePublishingQueue(queue, config) {
  if (queue.data.jobs.length > 5000) {
    const completed = queue.data.jobs.filter(job => job.status === 'published');
    const active = queue.data.jobs.filter(job => job.status !== 'published');
    if (active.length > 5000) throw new Error('Antrean aktif melebihi batas aman 5000 pekerjaan.');
    queue.data.jobs = [...completed.slice(-Math.max(0, 5000 - active.length)), ...active];
  }
  queue.data = validatePublishingQueue(queue.data, { windowMinutes: config.scheduler.windowMinutes, slots: config.scheduler.slots });
  fs.mkdirSync(path.dirname(queue.file), { recursive: true });
  queue.data.updatedAt = new Date().toISOString();
  // Published records retain their URL and occupied slot keys for deduplication.
  assertProjectStoragePath(queue.file, 'scheduler.queueFile');
  writeJsonAtomically(queue.file, queue.data);
}

function queueHasUrl(queue, url) {
  return queue.data.jobs.some(job => job.url === url && job.status !== 'cancelled');
}

function relativeProjectPath(file) {
  return path.relative(ROOT, file).split(path.sep).join('/');
}

function scheduleQueueJob(queue, config, candidate, rawFile, editedFile, caption, { status = 'queued', targetSlot = null } = {}) {
  const existing = queue.data.jobs.filter(job => job.status !== 'cancelled' && job.backlogDrained !== true);
  let slot;
  if (targetSlot) {
    if (existing.some(job => job.slotKey === targetSlot.slotKey || job.slotHistory?.includes(targetSlot.slotKey))) {
      throw new Error(`Slot persiapan ${targetSlot.slotKey} sudah digunakan atau tercatat dalam riwayat job lain.`);
    }
    const expectedSlotAt = zonedDateTimeToEpoch(targetSlot.date, targetSlot.time, targetSlot.timeZone || config.scheduler.timeZone);
    if (expectedSlotAt !== targetSlot.slotAt || targetSlot.slotKey !== `${targetSlot.date}@${targetSlot.time}`) {
      throw new Error('Target slot persiapan tidak konsisten dengan tanggal, waktu, atau zona waktu.');
    }
    slot = {
      date: targetSlot.date,
      time: targetSlot.time,
      slotKey: targetSlot.slotKey,
      slotAt: targetSlot.slotAt,
      scheduledAt: targetSlot.slotAt,
      timeZone: targetSlot.timeZone || config.scheduler.timeZone,
      lateStart: false
    };
  } else {
    slot = scheduleNextSlot(Date.now(), existing, {
      timeZone: config.scheduler.timeZone,
      slots: config.scheduler.slots,
      windowMinutes: config.scheduler.windowMinutes
    });
  }
  const job = {
    id: randomUUID(),
    url: candidate.url,
    ...getQueueAttribution(candidate),
    title: candidate.title,
    sourceTimestamp: candidate.timestamp,
    sourceCaption: caption || '',
    rawFile: relativeProjectPath(rawFile),
    editedFile: relativeProjectPath(editedFile),
    status,
    attempts: 0,
    createdAt: new Date().toISOString(),
    ...(targetSlot ? { preparationCycleKey: targetSlot.slotKey } : {}),
    ...slot
  };
  queue.data.jobs.push(job);
  savePublishingQueue(queue, config);
  print(`[SCHEDULED] ${job.date} ${job.time} ${job.timeZone} · ${getQueueAttributionLabel(job)} · ${job.id.slice(0, 8)}${job.lateStart ? ' · masuk slot aktif, diproses segera' : ''}`);
  return job;
}

function parseScheduleDelay(value) {
  const match = /^(\d{1,4})(s|m|h)$/i.exec(String(value || '').trim());
  if (!match) throw new Error('Format --after tidak valid. Gunakan contoh 5m, 30s, atau 2h.');
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const milliseconds = amount * (unit === 's' ? 1000 : unit === 'm' ? 60_000 : 3_600_000);
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 10_000 || milliseconds > 86_400_000) {
    throw new Error('Jadwal satu-kali harus berada antara 10 detik dan 24 jam dari sekarang.');
  }
  return milliseconds;
}

function scheduleLocalUpload(args, config) {
  const editedArgument = args[0];
  const valueAfter = flag => {
    const index = args.indexOf(flag);
    return index >= 0 ? String(args[index + 1] || '').trim() : '';
  };
  const rawArgument = valueAfter('--raw');
  const sourceArgument = valueAfter('--source-url');
  const delayArgument = valueAfter('--after');
  const caption = valueAfter('--caption');

  if (!editedArgument || !rawArgument || !sourceArgument || !delayArgument) {
    throw new Error('Gunakan: node src/cli.js queue add <edited.mp4> --raw <source.mp4> --source-url <instagram-reel-url> --after 5m [--caption "teks"] [--keep-files]');
  }

  const editedFile = assertProjectStoragePath(path.resolve(process.cwd(), editedArgument), 'queue.editedFile');
  const rawFile = assertProjectStoragePath(path.resolve(process.cwd(), rawArgument), 'queue.rawFile');
  if (editedFile === rawFile) throw new Error('File sumber dan hasil edit harus berbeda.');
  if (!fs.statSync(rawFile, { throwIfNoEntry: false })?.isFile()) throw new Error('File sumber tidak ditemukan atau bukan file biasa: ' + rawFile);
  if (!fs.statSync(editedFile, { throwIfNoEntry: false })?.isFile()) throw new Error('File hasil edit tidak ditemukan atau bukan file biasa: ' + editedFile);
  resolveQueuedMediaPath(relativeProjectPath(rawFile), config);
  resolveQueuedMediaPath(relativeProjectPath(editedFile), config);
  if (!/\.(mp4|mov|m4v|mkv|webm)$/i.test(rawFile)) throw new Error('File sumber harus berupa video.');
  if (!/\.mp4$/i.test(editedFile)) throw new Error('File hasil watermark untuk antrean harus berupa MP4.');

  const sourceUrl = normalizeUrl(sourceArgument, config);
  if (!isInstagramReelUrl(sourceUrl)) throw new Error('--source-url harus berupa URL Instagram Reel HTTPS yang valid.');
  const sourcePermission = assertVideoPermissionForUse(config, sourceUrl, 'queue_add');
  if (caption.length > 2200) throw new Error('Caption maksimal 2200 karakter.');

  const delayMs = parseScheduleDelay(delayArgument);
  const scheduledAt = Date.now() + delayMs;
  const local = getZonedParts(scheduledAt, config.scheduler.timeZone);
  const slotAt = zonedDateTimeToEpoch(local.date, local.time, config.scheduler.timeZone);
  const slotKey = local.date + '@' + local.time;
  const queue = loadPublishingQueue(config);

  if (queue.data.jobs.some(job => job.status !== 'cancelled' && (job.url === sourceUrl || job.slotKey === slotKey))) {
    throw new Error('URL sumber atau menit jadwal sudah tercatat dalam antrean aktif. Periksa dengan: node src/cli.js queue');
  }

  const job = {
    id: randomUUID(),
    url: sourceUrl,
    title: path.basename(editedFile),
    sourceCaption: caption,
    rawFile: relativeProjectPath(rawFile),
    editedFile: relativeProjectPath(editedFile),
    status: 'queued',
    ...(sourcePermission.bypassed ? {
      permissionBypass: true,
      permissionBypassAt: new Date().toISOString(),
      permissionBypassReason: 'permission_gate_disabled'
    } : {}),
    attempts: 0,
    manualSchedule: true,
    preserveFiles: args.includes('--keep-files'),
    createdAt: new Date().toISOString(),
    date: local.date,
    time: local.time,
    slotKey,
    slotAt,
    scheduledAt,
    timeZone: config.scheduler.timeZone,
    lateStart: false
  };

  queue.data.jobs.push(job);
  savePublishingQueue(queue, config);
  const second = String(local.second).padStart(2, '0');
  print('[SCHEDULED] Upload satu-kali masuk antrean: ' + job.date + ' ' + job.time + ':' + second + ' ' + job.timeZone + '.');
  if (sourcePermission.bypassed) print('[PERMISSION BYPASS] Job langsung masuk QUEUED tanpa approval Permission Gate; bypass dicatat pada audit lokal.');
  print('[SCHEDULED] Target file: ' + path.relative(ROOT, editedFile));
  print('[SCHEDULED] ID: ' + job.id.slice(0, 8) + ' · waktu tunda: ' + delayArgument + (job.preserveFiles ? ' · file dipertahankan' : ''));
  print('[NEXT] Jalankan: node src/cli.js autopilot --queue-only');
  return job;
}

function cleanupUploadedJob(job, config) {
  if (job.preserveFiles === true) {
    print('[KEEP] File sumber dan hasil edit dipertahankan sesuai opsi --keep-files.');
    return;
  }
  const branding = config.publish.branding;
  const targets = [];
  for (const [enabled, storedPath] of [
    [branding.deleteRawAfterUpload, job.rawFile],
    [branding.deleteEditedAfterUpload, job.editedFile]
  ]) {
    if (!enabled) continue;
    try { targets.push(resolveQueuedMediaPath(storedPath, config)); }
    catch (error) { print(`[WARN] Cleanup ditahan validasi keamanan untuk ${storedPath}: ${error.message}`); }
  }
  for (const target of [...new Set(targets)]) {
    try {
      fs.rmSync(target, { force: true });
      print(`[CLEANUP] File dihapus setelah upload berhasil: ${path.basename(target)}`);
    } catch (error) {
      print(`[WARN] Gagal menghapus ${path.basename(target)}: ${error.message}`);
    }
  }
}

function releasePendingApprovalJobsForBypass(queue, config) {
  let released = 0;
  const timestamp = new Date().toISOString();
  for (const job of queue.data.jobs) {
    if (job.status !== 'pending_approval') continue;
    const url = normalizePermissionUrl(job.url);
    if (!url) {
      print('[PUBLISH HOLD] ' + String(job.id || '').slice(0, 8) + ' tetap pending_approval karena URL sumber tidak valid.');
      continue;
    }
    job.status = 'queued';
    job.permissionBypass = true;
    job.permissionBypassAt = timestamp;
    job.permissionBypassReason = 'permission_gate_disabled';
    job.lastError = null;
    appendPermissionAudit(config, 'bypassed', 'autopilot_queue_confirmation', url, 'permission.enabled=false; owner-requested-live-autopilot');
    print('[QUEUE BYPASS] ' + String(job.id || '').slice(0, 8) + ' dilepas dari pending_approval; konfirmasi antrean dilewati.');
    released += 1;
  }
  if (released) {
    savePublishingQueue(queue, config);
    print('[QUEUE BYPASS] ' + released + ' job dipindahkan ke queued; seluruh bypass dicatat.');
  }
  return released;
}

async function publishDueQueueJobs(config, queue, history, { onlyJobId = null, onAccountSafetyStop = null, drainAllQueued = false, drainMissedQueued = false, minIntervalMs = DEFAULT_QUEUE_DRAIN_INTERVAL_MS } = {}) {
  const manualRequestDirectory = assertProjectStoragePath(
    resolveFromRoot(config.scheduler.manualPublishRequestDir || './data/manual-publish-requests'),
    'scheduler.manualPublishRequestDir'
  );
  processManualPublishRequests({
    directory: manualRequestDirectory,
    jobs: queue.data.jobs,
    persist: () => savePublishingQueue(queue, config),
    onResult: result => {
      const subject = result.jobId ? result.jobId.slice(0, 8) : result.requestId.slice(0, 8);
      print(`[MANUAL UPLOAD ${result.outcome.toUpperCase()}] ${subject} · ${safeConsoleText(result.reason, 200)}`);
    }
  });
  const backlogDrain = drainAllQueued || drainMissedQueued;
  let due;
  if (drainAllQueued) {
    due = getQueueDrainJobs(queue.data.jobs).filter(job => !onlyJobId || job.id === onlyJobId);
    const pendingApproval = queue.data.jobs.filter(job => job.status === 'pending_approval').length;
    const needsReview = queue.data.jobs.filter(job => job.status === 'needs_review').length;
    print(`[QUEUE DRAIN] ${due.length} job QUEUED dipilih tanpa menunggu slot jadwal; pending_approval=${pendingApproval} dan needs_review=${needsReview} tetap dikecualikan.`);
    print(`[QUEUE DRAIN] Jeda minimum ${Math.ceil(minIntervalMs / 60000)} menit dihitung setelah setiap upaya upload selesai. Validasi file/media dan kontrol operasional tetap berlaku; izin per-Reel mengikuti status Gate.`);
  } else if (drainMissedQueued) {
    due = getMissedQueueDrainJobs(queue.data.jobs, Date.now(), config.scheduler.windowMinutes)
      .filter(job => !onlyJobId || job.id === onlyJobId);
    print('[AUTOPILOT BACKLOG] ' + due.length + ' job QUEUED melewati jendela slot asli dipilih; job terjadwal di masa depan tidak disentuh.');
    print('[AUTOPILOT BACKLOG] Jeda minimum ' + Math.ceil(minIntervalMs / 60000) + ' menit setelah setiap upaya upload selesai; pending_approval, needs_review, dan jadwal manual satu-kali dikecualikan.');
  } else {
    const now = Date.now();
    queue.data.jobs = rescheduleMissedJobs(queue.data.jobs, now, {
      timeZone: config.scheduler.timeZone,
      slots: config.scheduler.slots,
      windowMinutes: config.scheduler.windowMinutes
    });
    savePublishingQueue(queue, config);
    due = getDueJobs(queue.data.jobs, Date.now()).filter(job => !onlyJobId || job.id === onlyJobId);
  }
  let lastUploadFinishedAt = null;
  let accountSafetyStop = null;
  const queueDrainPublishingStillEnabled = () => {
    try {
      const safeConfigPath = assertProjectStoragePath(CONFIG_PATH, 'config/config.json');
      const persisted = JSON.parse(fs.readFileSync(safeConfigPath, 'utf8'));
      const publishEnabled = persisted?.publish?.enabled;
      const permissionEnabled = persisted?.permission?.enabled;
      if (typeof publishEnabled !== 'boolean') return false;
      if (permissionEnabled !== undefined && typeof permissionEnabled !== 'boolean') return false;
      config.publish.enabled = publishEnabled;
      config.permission.enabled = permissionEnabled === undefined ? true : permissionEnabled;
      return publishEnabled;
    } catch {
      return false;
    }
  };
  for (const [dueIndex, job] of due.entries()) {
    let dailyQuota;
    try {
      dailyQuota = getDailyPublishingQuota({
        root: ROOT,
        timeZone: config.scheduler.timeZone || 'Asia/Jakarta',
        limit: config.scheduler.dailyPublishLimit ?? DEFAULT_DAILY_PUBLISH_LIMIT
      });
    } catch (error) {
      print(`[DAILY QUOTA HOLD] Ledger kuota tidak dapat diverifikasi; publikasi dihentikan: ${safeConsoleText(error.message, 300)}`);
      break;
    }
    if (dailyQuota.remaining <= 0) {
      print(`[DAILY QUOTA HOLD] Batas harian ${dailyQuota.limit} publikasi tercapai untuk ${dailyQuota.dateKey} (${dailyQuota.timeZone}); ${due.length} job tidak diproses lebih lanjut dan tetap mengikuti status antreannya.`);
      break;
    }
    if (backlogDrain && !queueDrainPublishingStillEnabled()) {
      print('[QUEUE DRAIN STOP] publish.enabled tidak aktif atau config lokal tidak dapat diverifikasi; tidak ada upload berikutnya yang dimulai.');
      break;
    }
    let rawFile;
    let editedFile;
    try {
      rawFile = resolveQueuedMediaPath(job.rawFile, config);
      editedFile = resolveQueuedMediaPath(job.editedFile, config);
    } catch (error) {
      job.status = 'needs_review';
      delete job.manualPublishRequestId;
      delete job.manualPublishRequestedAt;
      job.lastError = `Path file ditolak oleh validasi keamanan: ${error.message}`;
      savePublishingQueue(queue, config);
      print(`[REVIEW] ${job.id.slice(0, 8)} ditahan oleh validasi path keamanan.`);
      continue;
    }
    if (!fs.existsSync(editedFile)) {
      job.status = 'needs_review';
      delete job.manualPublishRequestId;
      delete job.manualPublishRequestedAt;
      job.lastError = `File hasil edit tidak ditemukan: ${job.editedFile}`;
      savePublishingQueue(queue, config);
      print(`[REVIEW] ${job.id.slice(0, 8)} tidak memiliki file hasil edit; tidak diunggah.`);
      continue;
    }
    if (!isInstagramUploadVideo(editedFile)) {
      job.status = 'needs_review';
      delete job.manualPublishRequestId;
      delete job.manualPublishRequestedAt;
      job.lastError = 'File hasil edit tidak terdeteksi sebagai video yang dapat diunggah.';
      savePublishingQueue(queue, config);
      print(`[REVIEW] ${job.id.slice(0, 8)} bukan file video yang valid.`);
      continue;
    }

    try {
      assertVideoPermissionForUse(config, job.url, 'scheduled_upload');
    } catch (error) {
      job.status = 'pending_approval';
      delete job.manualPublishRequestId;
      delete job.manualPublishRequestedAt;
      job.lastError = 'Permission Gate menahan publikasi: ' + error.message + '. Aktifkan gate dan pastikan izin valid sebelum approval.';
      savePublishingQueue(queue, config);
      print('[PERMISSION HOLD] ' + job.id.slice(0, 8) + ' dipindahkan ke pending_approval; tidak diunggah.');
      continue;
    }
    if (backlogDrain && lastUploadFinishedAt !== null) {
      const waitMs = getQueueDrainWaitMs(lastUploadFinishedAt, Date.now(), minIntervalMs);
      if (waitMs > 0) {
        printAutopilotProgress('QUEUE DRAIN COOLDOWN', `Upload berikutnya ditahan ${Math.ceil(waitMs / 1000)} detik agar jeda minimum tetap ${Math.ceil(minIntervalMs / 60000)} menit setelah upaya sebelumnya selesai.`, config.scheduler.timeZone);
        await sleep(waitMs);
      }
      if (!queueDrainPublishingStillEnabled()) {
        print('[QUEUE DRAIN STOP] publish.enabled nonaktif atau config lokal tidak valid setelah cooldown; tidak ada upload berikutnya yang dimulai.');
        break;
      }
      // Permission Gate is intentionally re-evaluated after cooldown. DISABLED
      // bypasses every per-Reel permission/approval check; ENABLED remains strict.
      try {
        assertVideoPermissionForUse(config, job.url, 'scheduled_upload');
      } catch (error) {
        job.status = 'pending_approval';
        delete job.manualPublishRequestId;
        delete job.manualPublishRequestedAt;
        job.lastError = 'Permission Gate menahan publikasi: ' + error.message;
        savePublishingQueue(queue, config);
        print('[PERMISSION HOLD] ' + job.id.slice(0, 8) + ' dipindahkan ke pending_approval; tidak diunggah.');
        continue;
      }
    }

    job.status = 'uploading';
    job.startedAt = new Date().toISOString();
    savePublishingQueue(queue, config);
    print(`\n[POSTING] ${backlogDrain ? 'AUTOPILOT BACKLOG' : job.date + ' ' + job.time + ' ' + job.timeZone} · ${safeConsoleText(job.title || job.url)}`);
    let uploadConfirmed = false;
    try {
      await uploadInstagramVideo(editedFile, config, ROOT, {
        caption: chooseUploadCaption({
          sourceCaption: job.sourceCaption,
          defaultCaption: config.publish.defaultCaption,
          preserveSourceCaption: config.publish.preserveSourceCaption !== false
        }),
        print
      });
      lastUploadFinishedAt = Date.now();
      if (backlogDrain && due[dueIndex + 1]?.status === 'queued') {
        due[dueIndex + 1].backlogNextAttemptAt = new Date(lastUploadFinishedAt + minIntervalMs).toISOString();
      }
      uploadConfirmed = true;
    } catch (error) {
      if (backlogDrain && error.code !== 'DAILY_PUBLISH_LIMIT_REACHED') {
        lastUploadFinishedAt = Date.now();
        if (due[dueIndex + 1]?.status === 'queued') {
          due[dueIndex + 1].backlogNextAttemptAt = new Date(lastUploadFinishedAt + minIntervalMs).toISOString();
        }
      }
      if (error.code === 'DAILY_PUBLISH_LIMIT_REACHED') {
        job.status = 'queued';
        job.lastError = error.message;
        savePublishingQueue(queue, config);
        print(`[DAILY QUOTA HOLD] ${job.id.slice(0, 8)} tetap QUEUED; kuota harian telah habis. Job berikutnya tidak dimulai.`);
        break;
      }
      const safety = classifyInstagramAccountSafetyError(error);
      if (safety.scope !== 'source') {
        job.attempts = Number(job.attempts || 0) + 1;
        job.status = 'needs_review';
        job.failedAt = new Date().toISOString();
        job.lastError = `Global Account Safety Guard aktif (${safety.category}); retry publikasi ditahan sampai akun diperiksa dan jeda keselamatan selesai.`;
        delete job.manualPublishRequestId;
        delete job.manualPublishRequestedAt;
        onAccountSafetyStop?.(safety, 'publisher');
        savePublishingQueue(queue, config);
        accountSafetyStop = safety;
        print(`[GLOBAL ACCOUNT SAFETY STOP] ${job.id.slice(0, 8)} ditahan sebagai needs_review; job due lainnya tidak dipublikasikan pada siklus ini.`);
        break;
      }

      job.attempts = Number(job.attempts || 0) + 1;
      job.lastError = error.message;
      job.failedAt = new Date().toISOString();
      const ambiguous = error.publishRequestStarted === true
        || /checkpoint|challenge|login_required|feedback_required|Please wait/i.test(error.message);
      if (job.manualSchedule === true || ambiguous || job.attempts >= config.scheduler.maxRetries) {
        job.status = 'needs_review';
        delete job.manualPublishRequestId;
        delete job.manualPublishRequestedAt;
        const reason = job.manualSchedule === true
          ? 'Jadwal satu-kali gagal dan tidak akan dipindahkan ke slot lain secara otomatis.'
          : 'Tidak diulang otomatis untuk mencegah posting duplikat atau mengatasi verifikasi.';
        print(`[REVIEW] ${job.id.slice(0, 8)}. ${reason} File dipertahankan: ${error.message}`);
      } else {
        job.status = 'queued';
        job.slotHistory = [...new Set([...(job.slotHistory || []), job.slotKey].filter(Boolean))];
        const occupiedWithoutThisJob = [
          ...queue.data.jobs.filter(item => item.id !== job.id && item.status !== 'cancelled'),
          { status: 'queued', slotHistory: job.slotHistory }
        ];
        const next = scheduleNextSlot(Date.now(), occupiedWithoutThisJob, {
          timeZone: config.scheduler.timeZone,
          slots: config.scheduler.slots,
          windowMinutes: config.scheduler.windowMinutes
        });
        Object.assign(job, next);
        delete job.manualPublishRequestId;
        delete job.manualPublishRequestedAt;
        print(`[RETRY] Persiapan/upload gagal sebelum request publikasi dimulai (${job.attempts}/${config.scheduler.maxRetries}). Slot baru: ${job.date} ${job.time} ${job.timeZone}. ${error.message}`);
      }
      savePublishingQueue(queue, config);
      if (backlogDrain && job.status === 'queued' && lastUploadFinishedAt !== null) {
        job.backlogNextAttemptAt = new Date(lastUploadFinishedAt + minIntervalMs).toISOString();
      }
      if (backlogDrain && job.status === 'needs_review') {
        job.backlogRecoveryStatus = 'needs_review';
        print('[QUEUE DRAIN STOP] Hasil upload perlu pemeriksaan manual; batch dihentikan agar tidak melanjutkan publikasi dengan status yang ambigu.');
        break;
      }
      continue;
    }

    if (uploadConfirmed) {
      job.status = 'published';
      job.publishedAt = new Date().toISOString();
      if (backlogDrain) {
        job.backlogDrained = true;
        job.backlogDrainedAt = job.publishedAt;
        job.backlogRecoveryStatus = 'published';
        delete job.backlogNextAttemptAt;
      }
      job.lastError = '';
      history.data.uploaded = [...(history.data.uploaded || []), job.url];
      try {
        savePublishingQueue(queue, config);
        saveDiscoveryHistory(history);
      } catch (error) {
        // The API confirmed publication. Never put this job back into the retry queue.
        job.status = 'needs_review';
        job.lastError = `Upload berhasil dikonfirmasi, tetapi penyimpanan status lokal gagal: ${error.message}`;
        print(`[WARN] ${job.lastError}`);
      }
      cleanupUploadedJob(job, config);
      print(`[PUBLISHED] ${job.id.slice(0, 8)} berhasil diunggah.`);
      if (job.status === 'needs_review') savePublishingQueue(queue, config);
    }
  }
  return accountSafetyStop
    ? { accountSafetyStop: true, source: 'publisher', safety: accountSafetyStop }
    : { accountSafetyStop: false };
}

function printSavedReelsProgress(progress, timeZone, dryRun = false) {
  if (!progress.total) return;
  const percent = value => `${(value / progress.total * 100).toFixed(1)}%`;
  const queueLabel = dryRun ? 'disiapkan (pending_approval)' : 'masuk antrean';
  printAutopilotProgress(
    'SAVED REELS PROGRESS',
    `Total ${progress.total} Reel unik; ${progress.published} sudah diposting (${percent(progress.published)}); ${progress.queued} ${queueLabel} (${percent(progress.queued)}); ${progress.waitingPermission} menunggu izin (${percent(progress.waitingPermission)}); ${progress.deferred} ditunda ke siklus berikutnya (${percent(progress.deferred)}); ${progress.failed} gagal/perlu pemeriksaan (${percent(progress.failed)}).`,
    timeZone
  );
}

async function discoverAndQueue(config, queue, history, {
  dryRun = false,
  savedReelsOnly = false,
  savedReelsBackfill = false,
  savedReelsOverride = null,
  includeSavedReels = true,
  maxCandidatesOverride = null,
  targetSlot = null,
  onAccountSafetyStop = null
} = {}) {
  if (config.discovery?.enabled !== true) throw new Error('discovery.enabled=false. Aktifkan melalui config/config.json.');
  if (!dryRun && (config.download.uploadAfterDownload !== true || config.publish.enabled !== true)) {
    throw new Error('Autopilot live membutuhkan download.uploadAfterDownload=true dan publish.enabled=true.');
  }
  if (config.publish?.branding?.enabled !== true) throw new Error('Watermark XARVIONEX harus aktif sebelum discovery diproses.');
  const hashtags = normalizeHashtags(config.discovery.hashtags);
  let skipHashtagSource = false;
  if (!savedReelsOnly && !['duckduckgo', 'bing', 'google'].includes(config.search.engine)) {
    skipHashtagSource = true;
    printAutopilotProgress('HASHTAG SOURCE CONFIG', 'search.engine tidak mendukung discovery hashtag; sumber hashtag dilewati, Saved Reels tetap diperiksa.', config.scheduler.timeZone);
  } else if (!savedReelsOnly && !hashtags.length) {
    skipHashtagSource = true;
    printAutopilotProgress('HASHTAG SOURCE CONFIG', 'Tidak ada hashtag valid di discovery.hashtags; sumber hashtag dilewati, Saved Reels tetap diperiksa.', config.scheduler.timeZone);
  }
  const uploaded = new Set(history.data.uploaded || []);
  const permissionGateEnabled = refreshPermissionGateState(config);
  const permissions = permissionGateEnabled ? loadPermissionStore(config) : { data: { schemaVersion: 1, records: [] } };
  if (!permissionGateEnabled) printAutopilotProgress('PERMISSION BYPASS', 'Gate DISABLED oleh owner: pemeriksaan izin per Reel dan konfirmasi antrean dilewati. Semua bypass dicatat; pastikan hak publikasi sudah dimiliki.', config.scheduler.timeZone);
  const candidates = [];
  const savedReelsProgress = { total: 0, published: 0, queued: 0, waitingPermission: 0, deferred: 0, failed: 0 };
  const seenSavedReels = new Set();
  printAutopilotProgress('DISCOVERY', savedReelsOnly
    ? 'Siklus event Saved Reels dimulai; hanya item baru yang diproses.'
    : `Siklus dimulai; ${hashtags.length} hashtag aktif; maksimal ${config.discovery.maxAgeDays} hari.`, config.scheduler.timeZone);
  printAutopilotProgress('MODE', dryRun
    ? 'PREPARE-ONLY: unduh dan watermark hanya untuk sumber berizin; publikasi dinonaktifkan.'
    : savedReelsBackfill
      ? 'SAVED REELS BACKFILL: unduh, watermark, dan masukkan job ke antrean; worker upload tidak dijalankan.'
      : 'LIVE: pekerjaan yang sudah disetujui dan jatuh tempo dapat dipublikasikan.', config.scheduler.timeZone);

  let authenticatedSearch = null;
  if (!savedReelsOnly && !skipHashtagSource) {
    const hashtagResult = await runIndependentInstagramSource(
      'hashtag',
      () => searchInstagramHashtagReels(hashtags, config, ROOT),
      { onAccountSafetyStop }
    );
    if (hashtagResult.status === 'account_safety_stop') {
      printAutopilotProgress('ACCOUNT SAFETY STOP', `Hashtag Discovery menerima sinyal ${hashtagResult.safety.category}; semua akses Instagram dihentikan sementara.`, config.scheduler.timeZone);
      return { accountSafetyStop: true, source: 'hashtag', safety: hashtagResult.safety };
    }
    if (hashtagResult.status === 'source_error') {
      skipHashtagSource = true;
      printAutopilotProgress('HASHTAG SOURCE ERROR', `Implementasi pencarian hashtag gagal secara lokal: ${safeConsoleText(hashtagResult.error.message, 500)}. Tidak ada retry/fallback hashtag pada siklus ini; Saved Reels tetap dilanjutkan.`, config.scheduler.timeZone);
    } else {
      authenticatedSearch = hashtagResult.value;
    }
  }

  if (savedReelsOnly) {
    printAutopilotProgress('SEARCH MODE', savedReelsBackfill
      ? 'Backfill manual: pencarian hashtag dilewati; seluruh Reel tersimpan dalam snapshot diperiksa untuk dimasukkan ke antrean.'
      : 'Event watcher: pencarian hashtag dilewati; hanya Saved Reels baru yang diproses.', config.scheduler.timeZone);
  } else if (skipHashtagSource) {
    printAutopilotProgress('SEARCH MODE', 'Hashtag Discovery tidak tersedia pada siklus ini; pemeriksaan Saved Reels tetap independen.', config.scheduler.timeZone);
  } else if (authenticatedSearch) {
    printAutopilotProgress('SEARCH MODE', `Instagram Reels SERP melalui sesi @${authenticatedSearch.authenticatedAs || 'akun aktif'}; ${hashtags.length} query hashtag; cooldown ${config.search.authenticatedHashtagDelayMs} ms.`, config.scheduler.timeZone);
  } else {
    printAutopilotProgress('SEARCH MODE', 'Sesi Python tidak tersedia atau pencarian autentikasi dinonaktifkan; memakai fallback mesin pencari publik.', config.scheduler.timeZone);
  }

  for (const [index, hashtag] of (savedReelsOnly || skipHashtagSource ? [] : hashtags).entries()) {
    printAutopilotProgress('SEARCH', `Hashtag ${index + 1}/${hashtags.length}: ${hashtag}; memulai pencarian.`, config.scheduler.timeZone);
    let reelItems = [];
    let useAuthenticatedMetadata = Boolean(authenticatedSearch);
    if (authenticatedSearch) {
      const groups = Array.isArray(authenticatedSearch.hashtags) ? authenticatedSearch.hashtags : [];
      const group = groups.find(item => String(item.hashtag || '').toLowerCase() === hashtag.toLowerCase());
      reelItems = Array.isArray(group?.results) ? group.results : [];
      const rawClipCount = Number(group?.rawClipCount || 0);
      const skippedCount = Number(group?.skippedCount || 0);
      const status = String(group?.status || (reelItems.length ? 'ok' : 'empty')).toLowerCase();
      if (!group) {
        printAutopilotProgress('SEARCH WARN', `${hashtag}: tidak ada grup hasil pada respons Instagram.`, config.scheduler.timeZone);
      } else {
        printAutopilotProgress('SEARCH', `${hashtag}: Reels SERP mengembalikan ${rawClipCount} item; ${reelItems.length} video valid; ${skippedCount} dilewati (status ${status}).`, config.scheduler.timeZone);
      }

      if (shouldUsePublicHashtagFallback(group, reelItems)) {
        useAuthenticatedMetadata = false;
        printAutopilotProgress('SEARCH FALLBACK', `${hashtag}: Instagram tidak memberikan Reel yang dapat digunakan (status ${status}); mencoba pencarian publik.`, config.scheduler.timeZone);
      }
    }

    if (!useAuthenticatedMetadata) {
      const query = `site:instagram.com/reel/ ${hashtag.slice(1)} Instagram Reel video`;
      try {
        const search = await searchPublicWeb(query, {
          ...config,
          target: { ...config.target, maxResults: config.discovery.candidatesPerHashtag }
        }, 'reel');
        reelItems = search.results;
        if (search.provider) printAutopilotProgress('SEARCH FALLBACK', `${hashtag}: hasil publik diperoleh dari ${search.provider} (${reelItems.length} URL).`, config.scheduler.timeZone);
        if (!reelItems.length) {
          printAutopilotProgress('SEARCH FALLBACK STATUS', `${hashtag}: ${String(search.status || 'source_unavailable').toUpperCase()}; tidak ada URL Reel yang dapat digunakan.`, config.scheduler.timeZone);
          for (const attempt of search.attempts || []) {
            printAutopilotProgress('SEARCH SOURCE', `${hashtag} · ${attempt.provider}: ${attempt.status.toUpperCase()}${attempt.code ? ` · ${attempt.code}` : ''}${attempt.detail ? ` · ${safeConsoleText(attempt.detail, 180)}` : ''}`, config.scheduler.timeZone);
          }
          if (search.failures.length) printAutopilotProgress('SEARCH WARN', `${hashtag}: ${search.failures.join(' | ')}`, config.scheduler.timeZone);
        }
      } catch (error) {
        printAutopilotProgress('SEARCH ERROR', `${hashtag}: ${error.message}`, config.scheduler.timeZone);
        continue;
      }
      printAutopilotProgress('SEARCH', `${hashtag}: ${reelItems.length} URL Reel ditemukan melalui pencarian publik.`, config.scheduler.timeZone);
    }

    for (const [candidateIndex, item] of reelItems.entries()) {
      let url;
      try {
        url = normalizeUrl(item.url, config);
      } catch {
        printAutopilotProgress('SKIP', `Kandidat ${candidateIndex + 1} diabaikan karena URL Instagram tidak valid.`, config.scheduler.timeZone);
        continue;
      }
      if (!isInstagramReelUrl(url)) continue;
      if (uploaded.has(url) || queueHasUrl(queue, url) || candidates.some(candidate => candidate.url === url)) {
        printAutopilotProgress('DEDUP', `Kandidat ${candidateIndex + 1}/${reelItems.length} dilewati karena sudah tercatat.`, config.scheduler.timeZone);
        continue;
      }

      if (useAuthenticatedMetadata) {
        const timestamp = Number(item.timestamp);
        if (item.isVideo !== true || !Number.isFinite(timestamp) || timestamp <= 0) {
          printAutopilotProgress('SKIP', `Metadata video/tanggal tidak lengkap untuk ${url}; kandidat tidak dimasukkan.`, config.scheduler.timeZone);
          continue;
        }
        candidates.push({
          url,
          hashtag,
          source: 'hashtag',
          title: safeConsoleText(item.title || 'Instagram Reel', 120),
          caption: String(item.caption || ''),
          timestamp,
          viewCount: Number(item.viewCount || 0),
          likeCount: Number(item.likeCount || 0),
          commentCount: Number(item.commentCount || 0),
          isVideo: true
        });
        printAutopilotProgress('METADATA', `Metadata Reel diterima dari Instagram: ${url}`, config.scheduler.timeZone);
      } else {
        printAutopilotProgress('METADATA', `Memeriksa video ${candidateIndex + 1}/${reelItems.length}: ${url}`, config.scheduler.timeZone);
        try {
          const metadata = await inspectCandidateVideo(url, hashtag, config);
          if (metadata) candidates.push(metadata);
        } catch (error) {
          const safety = classifyInstagramAccountSafetyError(error);
          if (safety.scope !== 'source') {
            if (savedReelsOnly) throw error;
            onAccountSafetyStop?.(safety, 'hashtag_metadata');
            printAutopilotProgress('ACCOUNT SAFETY STOP', `Metadata Hashtag Discovery menerima sinyal ${safety.category}; pipeline Instagram dihentikan.`, config.scheduler.timeZone);
            return { accountSafetyStop: true, source: 'hashtag_metadata', safety };
          }
          printAutopilotProgress('HASHTAG METADATA ERROR', `Pemeriksaan metadata kandidat gagal secara lokal: ${safeConsoleText(error.message, 400)}. Kandidat dilewati; Saved Reels tetap dapat diperiksa.`, config.scheduler.timeZone);
        }
      }
    }
  }

  if (includeSavedReels && config.discovery.savedReels.enabled === true) {
    let savedReels = savedReelsOverride;
    if (!savedReels) {
      const savedResult = await runIndependentInstagramSource(
        'saved_reels',
        () => listInstagramSavedReels(config, ROOT),
        { onAccountSafetyStop }
      );
      if (savedResult.status === 'account_safety_stop') {
        printAutopilotProgress('ACCOUNT SAFETY STOP', `Saved Reels menerima sinyal ${savedResult.safety.category}; semua akses Instagram dihentikan sementara.`, config.scheduler.timeZone);
        return { accountSafetyStop: true, source: 'saved_reels', safety: savedResult.safety };
      }
      if (savedResult.status === 'source_error') {
        printAutopilotProgress('SAVED REELS SOURCE ERROR', `Implementasi Saved Reels gagal secara lokal: ${safeConsoleText(savedResult.error.message, 500)}. Hashtag Discovery tidak terpengaruh.`, config.scheduler.timeZone);
      } else {
        savedReels = savedResult.value;
      }
    }

    if (!savedReels) {
      printAutopilotProgress('SAVED REELS', 'Sumber Saved Reels tidak aktif atau sesi Python belum tersedia.', config.scheduler.timeZone);
    } else {
      printAutopilotProgress(
        'SAVED REELS',
        'Akun @' + (savedReels.authenticatedAs || 'akun aktif')
          + '; ' + savedReels.collectionCount + ' koleksi; '
          + savedReels.inspectedCount + ' item diperiksa; '
          + savedReels.results.length + ' Reel valid; '
          + savedReels.skippedCount + ' dilewati (status ' + savedReels.status + ').',
        config.scheduler.timeZone
      );

      for (const [candidateIndex, item] of savedReels.results.entries()) {
        let url;
        try {
          url = normalizeUrl(item.url, config);
        } catch {
          printAutopilotProgress('SAVED REELS SKIP', 'Item tersimpan ' + (candidateIndex + 1) + ' memiliki URL tidak valid.', config.scheduler.timeZone);
          continue;
        }
        if (!isInstagramReelUrl(url)) continue;
        if (seenSavedReels.has(url)) {
          printAutopilotProgress('SAVED REELS DEDUP', url + ' muncul lebih dari sekali dalam hasil koleksi; duplikat diabaikan.', config.scheduler.timeZone);
          continue;
        }
        seenSavedReels.add(url);
        savedReelsProgress.total += 1;

        const existingJob = queue.data.jobs.find(job => job.url === url && job.status !== 'cancelled');
        if (uploaded.has(url) || existingJob?.status === 'published') {
          savedReelsProgress.published += 1;
          printAutopilotProgress('ALREADY PUBLISHED', url + ' sudah tercatat berhasil diposting; tidak akan diproses ulang.', config.scheduler.timeZone);
          continue;
        }
        if (existingJob) {
          savedReelsProgress.queued += 1;
          printAutopilotProgress('ALREADY QUEUED', url + ' sudah memiliki job berstatus ' + existingJob.status + '; tidak dibuatkan job duplikat.', config.scheduler.timeZone);
          continue;
        }

        const timestamp = Number(item.timestamp);
        if (item.isVideo !== true || !Number.isFinite(timestamp) || timestamp <= 0) {
          savedReelsProgress.failed += 1;
          printAutopilotProgress('SAVED REELS SKIP', 'Metadata video/tanggal tidak lengkap untuk ' + url + '.', config.scheduler.timeZone);
          continue;
        }

        const existingCandidate = candidates.find(candidate => candidate.url === url);
        if (existingCandidate) {
          existingCandidate.source = 'saved_reels';
          existingCandidate.title = safeConsoleText(item.title || existingCandidate.title || 'Instagram Saved Reel', 120);
          existingCandidate.caption = String(item.caption || existingCandidate.caption || '');
          existingCandidate.timestamp = timestamp;
          existingCandidate.viewCount = Number(item.viewCount || existingCandidate.viewCount || 0);
          existingCandidate.likeCount = Number(item.likeCount || existingCandidate.likeCount || 0);
          existingCandidate.commentCount = Number(item.commentCount || existingCandidate.commentCount || 0);
          printAutopilotProgress('SAVED REELS ITEM', 'Kandidat tersimpan digabungkan dengan hasil discovery yang sudah ada: ' + url, config.scheduler.timeZone);
          continue;
        }

        candidates.push({
          url,
          source: 'saved_reels',
          title: safeConsoleText(item.title || 'Instagram Saved Reel', 120),
          caption: String(item.caption || ''),
          timestamp,
          viewCount: Number(item.viewCount || 0),
          likeCount: Number(item.likeCount || 0),
          commentCount: Number(item.commentCount || 0),
          isVideo: true
        });
        printAutopilotProgress('SAVED REELS ITEM', 'Kandidat tersimpan ditambahkan: ' + url, config.scheduler.timeZone);
      }
    }
  } else if (!includeSavedReels) {
    printAutopilotProgress('SAVED REELS', 'Pemeriksaan ditunda sampai pencarian hashtag selesai.', config.scheduler.timeZone);
  } else {
    printAutopilotProgress('SAVED REELS', 'Sumber Saved Reels dinonaktifkan melalui konfigurasi.', config.scheduler.timeZone);
  }

  printAutopilotProgress('METADATA', `${candidates.length} kandidat lolos pemeriksaan metadata video.`, config.scheduler.timeZone);
  const relevanceConfig = config.discovery.relevance;
  const gate = gateDiscoveryCandidates(candidates, {
    hashtags,
    keywords: relevanceConfig.keywords,
    minMatches: relevanceConfig.minMatches,
    relevanceEnabled: relevanceConfig.enabled,
    permissionRecords: permissions.data.records,
    permissionEnabled: permissionGateEnabled
  });
  for (const decision of gate.decisions) {
    const item = decision.candidate;
    if (decision.status === 'irrelevant' || decision.status === 'uncertain') {
      printAutopilotProgress(
        'RELEVANCE FILTER',
        `${item.source || 'unknown'} · ${item.url} · ${decision.relevance.status} (${decision.relevance.reason}); tidak diteruskan.`,
        config.scheduler.timeZone
      );
      continue;
    }
    if (item.source === 'saved_reels') {
      printAutopilotProgress('SAVED REELS POLICY', `${item.url} · filter relevansi dan batas usia dilewati; ${permissionGateEnabled ? 'pemeriksaan izin tetap wajib.' : 'Permission Gate bypass owner aktif.'}`, config.scheduler.timeZone);
    } else {
      printAutopilotProgress(
        'RELEVANCE OK',
        `${item.source || 'unknown'} · ${item.url} · cocok: ${decision.relevance.matches.join(', ') || decision.relevance.reason}.`,
        config.scheduler.timeZone
      );
    }
    if (decision.status === 'blocked') {
      if (item.source === 'saved_reels') savedReelsProgress.waitingPermission += 1;
      printAutopilotProgress('PERMISSION BLOCK', `${item.url} · ${decision.permission.reason}; download ditahan.`, config.scheduler.timeZone);
    } else if (decision.status === 'bypassed') {
      appendPermissionAudit(config, 'bypassed', 'autopilot_candidate', item.url, 'permission.enabled=false');
      printAutopilotProgress('PERMISSION BYPASS', `${item.url} · pemeriksaan izin dilewati oleh owner override; tercatat di audit lokal.`, config.scheduler.timeZone);
    } else {
      printAutopilotProgress('PERMISSION OK', `${item.url} · izin eksplisit mencakup download, edit, watermark, dan repost.`, config.scheduler.timeZone);
    }
  }
  const hashtagRelevanceSummary = gate.decisions
    .filter(decision => decision.candidate.source !== 'saved_reels')
    .reduce((summary, decision) => {
      summary[decision.relevance.status] += 1;
      return summary;
    }, { relevant: 0, irrelevant: 0, uncertain: 0 });
  const permittedCandidates = gate.permittedCandidates;
  const blockedCandidates = gate.permissionSummary.blocked;
  printAutopilotProgress(
    'HASHTAG RELEVANCE SUMMARY',
    `${hashtagRelevanceSummary.relevant} relevan; ${hashtagRelevanceSummary.irrelevant} tidak relevan; ${hashtagRelevanceSummary.uncertain} tidak pasti.`,
    config.scheduler.timeZone
  );
  printAutopilotProgress('PERMISSION SUMMARY', `${gate.permissionSummary.permitted} diizinkan; ${blockedCandidates} diblokir; ${gate.permissionSummary.bypassed} bypass owner; ${candidates.length} diperiksa.`, config.scheduler.timeZone);

  const savedPermittedCandidates = permittedCandidates.filter(item => item.source === 'saved_reels');
  const hashtagPermittedCandidates = permittedCandidates.filter(item => item.source !== 'saved_reels');
  const rankedSavedReels = rankVideoCandidates(savedPermittedCandidates, { includeOlder: true });
  const rankedHashtagReels = rankVideoCandidates(hashtagPermittedCandidates, { maxAgeDays: config.discovery.maxAgeDays });
  const rankedSavedUrls = new Set(rankedSavedReels.map(item => item.url));
  for (const item of savedPermittedCandidates) {
    if (!rankedSavedUrls.has(item.url)) savedReelsProgress.failed += 1;
  }
  // Saved Reels are the requested primary source; process them before hashtag candidates.
  const ranked = [...rankedSavedReels, ...rankedHashtagReels];
  printAutopilotProgress('RANKING', `${ranked.length} kandidat lolos validasi metadata dan dapat diperingkatkan.`, config.scheduler.timeZone);
  if (!ranked.length) {
    printAutopilotProgress('DISCOVERY', 'Tidak ada Reel yang lolos filter dan siap diproses. Antrean yang sudah ada tetap dipertahankan.', config.scheduler.timeZone);
    printSavedReelsProgress(savedReelsProgress, config.scheduler.timeZone, dryRun);
    return 0;
  }
  const selectionLimit = maxCandidatesOverride === null
    ? config.discovery.maxPerRun
    : maxCandidatesOverride;
  if (!Number.isInteger(selectionLimit) || selectionLimit < 1 || selectionLimit > 50) {
    throw new RangeError('maxCandidatesOverride harus 1 sampai 50.');
  }
  const selected = ranked.slice(0, selectionLimit);
  const selectedSavedUrls = new Set(selected.filter(item => item.source === 'saved_reels').map(item => item.url));
  savedReelsProgress.deferred = rankedSavedReels.filter(item => !selectedSavedUrls.has(item.url)).length;
  printAutopilotProgress('SELECTION', `${selected.length} kandidat dipilih dari ${ranked.length}; batas per siklus ${selectionLimit}.`, config.scheduler.timeZone);
  let queuedCount = 0;
  for (const [index, item] of selected.entries()) {
    let savedItemQueued = false;
    printAutopilotProgress('PREPARE', `Kandidat ${index + 1}/${selected.length}: ${safeConsoleText(item.title || item.url)} · ${safeConsoleText(item.hashtag, 60)}.`, config.scheduler.timeZone);
    try {
      printAutopilotProgress('DOWNLOAD', `Mulai mengunduh kandidat: ${item.url}`, config.scheduler.timeZone);
      assertVideoPermissionForUse(config, item.url, 'autopilot_download');
      const result = await downloadOne(item.url, config, { deferPublish: true, returnDetails: true, permissionGateEvaluated: true });
      const videos = [...new Set((result?.files || []).filter(isInstagramUploadVideo))];
      printAutopilotProgress('DOWNLOAD', `Selesai; ${videos.length} file video valid ditemukan.`, config.scheduler.timeZone);
      if (!videos.length) {
        if (item.source === 'saved_reels') savedReelsProgress.failed += 1;
        printAutopilotProgress('SKIP', 'Kandidat tidak menghasilkan file video untuk antrean.', config.scheduler.timeZone);
        continue;
      }
      const sourceHashtags = Array.isArray(result.hashtags) ? result.hashtags.length : 0;
      printAutopilotProgress('CAPTION', `Metadata caption diambil; ${sourceHashtags} hashtag sumber ditemukan.`, config.scheduler.timeZone);
      const videosToQueue = targetSlot ? videos.slice(0, 1) : videos;
      for (const [videoIndex, rawFile] of videosToQueue.entries()) {
        printAutopilotProgress('WATERMARK', `Memproses watermark XARVIONEX untuk file ${videoIndex + 1}/${videos.length}.`, config.scheduler.timeZone);
        const editedFile = await renderXarvionexWatermark(rawFile, config, ROOT, { print });
        printAutopilotProgress('WATERMARK', `Selesai: ${path.basename(editedFile)}.`, config.scheduler.timeZone);
        const status = getDiscoveryQueueStatus({ dryRun });
        const job = scheduleQueueJob(queue, config, item, rawFile, editedFile, result.caption || '', { status, targetSlot });
        queuedCount += 1;
        savedItemQueued = true;
        printAutopilotProgress('QUEUE', `Job ${job.id} tersimpan dengan status ${job.status.toUpperCase()} pada ${job.date} ${job.time} ${job.timeZone}.`, config.scheduler.timeZone);
      }
      if (savedItemQueued && item.source === 'saved_reels') savedReelsProgress.queued += 1;
    } catch (error) {
      if (item.source === 'saved_reels') {
        if (savedItemQueued) savedReelsProgress.queued += 1;
        else savedReelsProgress.failed += 1;
      }
      const safety = classifyInstagramAccountSafetyError(error);
      if (safety.scope !== 'source') {
        if (savedReelsOnly) throw error;
        onAccountSafetyStop?.(safety, item.source === 'saved_reels' ? 'saved_reels_processing' : 'hashtag_processing');
        printAutopilotProgress('ACCOUNT SAFETY STOP', `Pemrosesan kandidat ${item.source || 'Instagram'} menerima sinyal ${safety.category}; sumber lain dan publisher dihentikan sementara.`, config.scheduler.timeZone);
        return { accountSafetyStop: true, source: item.source || 'candidate_processing', safety };
      }
      printAutopilotProgress('PREPARE ERROR', `Persiapan kandidat gagal; file yang telah dibuat dipertahankan. ${safeConsoleText(error.message, 500)}`, config.scheduler.timeZone);
    }
  }
  printAutopilotProgress('SUMMARY', `${queuedCount} job baru masuk antrean.`, config.scheduler.timeZone);
  printSavedReelsProgress(savedReelsProgress, config.scheduler.timeZone, dryRun);
  if (dryRun) printAutopilotProgress('DRY RUN', 'Tidak ada fungsi upload yang dijalankan. Job baru berstatus pending_approval; Autopilot LIVE memproses job terjadwal tanpa konfirmasi antrean terpisah setelah pemeriksaan izin lolos atau Permission Gate sengaja dinonaktifkan oleh owner.', config.scheduler.timeZone);
  return queuedCount;
}


async function pollSavedReelsWatch(config, queue, history, watcher, { onAccountSafetyStop = null } = {}) {
  const savedResult = await runIndependentInstagramSource(
    'saved_reels',
    () => listInstagramSavedReels(config, ROOT),
    { onAccountSafetyStop }
  );
  if (savedResult.status === 'account_safety_stop') {
    printAutopilotProgress('ACCOUNT SAFETY STOP', `Saved Reels menerima sinyal ${savedResult.safety.category}; semua akses Instagram dihentikan sementara.`, config.scheduler.timeZone);
    return { watcher, initialized: false, accountSafetyStop: true, safety: savedResult.safety, detectedCount: 0, processedCount: 0, deferredCount: 0 };
  }
  if (savedResult.status === 'source_error') {
    printAutopilotProgress('SAVED REELS SOURCE ERROR', `Pembacaan Saved Reels gagal pada sumber ini: ${safeConsoleText(savedResult.error.message, 500)}. Status watcher tidak diubah; sumber hashtag tetap berjalan.`, config.scheduler.timeZone);
    return { watcher, initialized: false, sourceError: true, error: savedResult.error, detectedCount: 0, processedCount: 0, deferredCount: 0 };
  }
  const snapshot = savedResult.value;

  if (!snapshot) {
    printAutopilotProgress('SAVED REELS WATCH', 'Watcher aktif tetapi sesi Python/Saved Reels belum tersedia; pemeriksaan akan dicoba lagi.', config.scheduler.timeZone);
    return { watcher, initialized: false, detectedCount: 0, processedCount: 0, deferredCount: 0 };
  }

  const result = await runSavedReelsWatchCycle({
    state: watcher.data,
    snapshot,
    maxPerCycle: config.discovery.maxPerRun,
    processItems: async items => {
      const account = snapshot.authenticatedAs ? '@' + snapshot.authenticatedAs : 'akun aktif';
      printAutopilotProgress('SAVED REELS NOTIFICATION', `${items.length} Reel baru terdeteksi pada daftar simpan ${account}; mulai pipeline otomatis.`, config.scheduler.timeZone);
      for (const item of items) {
        printAutopilotProgress('SAVED REELS NEW', item.url, config.scheduler.timeZone);
      }
      await discoverAndQueue(config, queue, history, {
        dryRun: false,
        savedReelsOnly: true,
        savedReelsOverride: { ...snapshot, results: items }
      });
    }
  });

  watcher.data = result.state;
  saveSavedReelsWatchState(watcher);

  if (result.baseline) {
    const reason = result.accountChanged ? 'akun berubah' : 'baseline awal';
    printAutopilotProgress('SAVED REELS WATCH', `${reason}; ${snapshot.results.length} item tersimpan dicatat tanpa notifikasi untuk simpanan lama.`, config.scheduler.timeZone);
  } else if (result.detectedCount) {
    printAutopilotProgress('SAVED REELS WATCH', `${result.processedCount}/${result.detectedCount} Reel baru diproses pada siklus ini; ${result.deferredCount} menunggu pemeriksaan berikutnya.`, config.scheduler.timeZone);
  }

  return {
    watcher,
    initialized: true,
    detectedCount: result.detectedCount,
    processedCount: result.processedCount,
    deferredCount: result.deferredCount
  };
}

async function runSavedReelsBackfill(config) {
  const permissionGateEnabled = refreshPermissionGateState(config);
  if (!permissionGateEnabled) {
    print('[PERMISSION BYPASS] Saved Reels Backfill berjalan tanpa pemeriksaan izin per-Reel atau approval; bypass dicatat ke audit lokal.');
  }
  if (config.discovery?.savedReels?.enabled !== true) {
    throw new Error('Saved Reels dinonaktifkan melalui discovery.savedReels.enabled.');
  }
  if (config.publish?.enabled !== true || config.download?.uploadAfterDownload !== true) {
    throw new Error('Aktifkan publish dan auto-upload melalui menu 5 > 10 sebelum menyiapkan backlog Saved Reels.');
  }
  if (config.publish?.branding?.enabled !== true) {
    throw new Error('Watermark XARVIONEX wajib aktif sebelum backfill.');
  }

  const lockFile = acquireAutopilotLock(config);
  const accountSafetyStatePath = assertProjectStoragePath(
    path.join(ROOT, 'data', 'instagram-account-safety.json'),
    'accountSafetyState'
  );
  let accountSafetyState;
  const onAccountSafetyStop = (classification, source) => {
    accountSafetyState = {
      schemaVersion: 1,
      pausedUntil: getAccountSafetyPauseUntil(classification, Date.now(), accountSafetyState?.pausedUntil || 0),
      source,
      category: classification.category,
      triggeredAt: new Date().toISOString()
    };
    saveAccountSafetyState(accountSafetyStatePath, accountSafetyState);
    printAutopilotProgress(
      'GLOBAL ACCOUNT SAFETY PAUSE',
      `Backfill dihentikan oleh sinyal ${classification.category}; jeda akun disimpan sebelum request berikutnya.`,
      config.scheduler.timeZone
    );
  };

  try {
    accountSafetyState = loadAccountSafetyState(accountSafetyStatePath);
    if (accountSafetyState.pausedUntil > Date.now()) {
      throw new Error(`Global Account Safety Guard aktif (${accountSafetyState.category}); backfill ditahan ${Math.ceil((accountSafetyState.pausedUntil - Date.now()) / 1000)} detik lagi.`);
    }

    const queue = loadPublishingQueue(config);
    const history = loadDiscoveryHistory(config);
    printAutopilotProgress(
      'SAVED REELS BACKFILL',
      `Memeriksa hingga ${config.discovery.savedReels.limit} Reel yang saat ini tersimpan. Operasi ini menyiapkan file dan job queue; tidak memublikasikan.`,
      config.scheduler.timeZone
    );

    const savedResult = await runIndependentInstagramSource(
      'saved_reels_backfill',
      () => listInstagramSavedReels(config, ROOT),
      { onAccountSafetyStop }
    );

    if (savedResult.status === 'account_safety_stop') {
      throw new Error(`Backfill dihentikan oleh Global Account Safety Guard (${savedResult.safety.category}). Periksa akun sebelum mencoba lagi.`);
    }
    if (savedResult.status === 'source_error') {
      throw new Error('Pembacaan Saved Reels gagal: ' + safeConsoleText(savedResult.error.message, 400));
    }

    const snapshot = savedResult.value;
    if (!snapshot) {
      throw new Error('Saved Reels tidak tersedia. Periksa session Python dan status login.');
    }
    if (!Array.isArray(snapshot.results)) {
      throw new Error('Respons Saved Reels tidak valid: daftar Reel bukan array. Backfill dihentikan tanpa membuat job.');
    }

    printAutopilotProgress(
      'SAVED REELS BACKFILL',
      'Akun @' + (snapshot.authenticatedAs || 'akun aktif')
        + '; ' + snapshot.collectionCount + ' koleksi; '
        + snapshot.inspectedCount + ' item diperiksa; '
        + snapshot.results.length + ' Reel valid; '
        + snapshot.skippedCount + ' dilewati (status ' + snapshot.status + ').',
      config.scheduler.timeZone
    );

    const result = await discoverAndQueue(config, queue, history, {
      dryRun: false,
      savedReelsOnly: true,
      savedReelsBackfill: true,
      savedReelsOverride: snapshot,
      maxCandidatesOverride: config.discovery.savedReels.limit,
      onAccountSafetyStop
    });

    if (result?.accountSafetyStop) {
      throw new Error('Backfill dihentikan oleh Global Account Safety Guard.');
    }

    printQueue(queue, config);
    printAutopilotProgress(
      'SAVED REELS BACKFILL COMPLETE',
      'Selesai menyiapkan kandidat dalam batas snapshot. Saat Permission Gate ENABLED, publikasi mensyaratkan izin per-Reel yang valid; saat DISABLED, seluruh pemeriksaan izin/approval Gate dilewati. Validasi media dan Global Account Safety Guard tetap berlaku.',
      config.scheduler.timeZone
    );
    return result;
  } finally {
    try {
      const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      if (lock.pid === process.pid) fs.rmSync(lockFile, { force: true });
    } catch (error) {
      print('[WARN] Lock backfill tidak dapat dibersihkan otomatis: ' + safeConsoleText(error.message, 240));
    }
  }
}

function getReadyQueueJobs(queue) {
  return queue.data.jobs.filter(job => job.status === 'queued')
    .sort((a, b) => {
      const aRequested = Number.isFinite(Date.parse(a.manualPublishRequestedAt || ''));
      const bRequested = Number.isFinite(Date.parse(b.manualPublishRequestedAt || ''));
      if (aRequested !== bRequested) return aRequested ? -1 : 1;
      return Number(a.scheduledAt) - Number(b.scheduledAt);
    });
}

function printReadyQueue(queue, config) {
  const ready = getReadyQueueJobs(queue);
  const pending = queue.data.jobs.filter(job => job.status === 'pending_approval').length;
  const review = queue.data.jobs.filter(job => job.status === 'needs_review').length;
  print(`\n[READY QUEUE] ${ready.length} job QUEUED dapat dipilih · zona waktu ${config.scheduler.timeZone}.`);
  if (!ready.length) print('Tidak ada job QUEUED yang siap dipilih.');
  ready.forEach((job, index) => {
    const requested = Number.isFinite(Date.parse(job.manualPublishRequestedAt || ''));
    print(`${String(index + 1).padStart(2, '0')}. ${requested ? 'MANUAL REQUEST' : 'SCHEDULED'} · ${job.date} ${job.time} ${job.timeZone || config.scheduler.timeZone} · ${safeConsoleText(job.title || job.url)}`);
    print(`    ID: ${job.id}`);
  });
  print(`[NOT ELIGIBLE] pending_approval=${pending} · needs_review=${review}`);
  print('[INFO] Hanya job QUEUED yang dapat dipilih. Gate DISABLED melewati seluruh pemeriksaan izin; Gate ENABLED memeriksa izin secara ketat. Validasi file/upload tetap dijalankan.');
  return ready;
}

function printQueue(queue, config) {
  const jobs = getUpcomingJobs(queue.data.jobs);
  print(`\n[QUEUE] ${jobs.length} pekerjaan aktif; zona waktu ${config.scheduler.timeZone}.`);
  if (!jobs.length) print('Belum ada video dalam antrean.');
  const now = Date.now();
  for (const job of jobs) {
    const safeTitle = safeConsoleText(job.title || job.url);
    const originalBacklogAt = job.status === 'queued' ? getBacklogOriginalSlotAt(job) : null;
    const missed = job.status === 'queued' && Number.isSafeInteger(originalBacklogAt)
      && now >= originalBacklogAt + config.scheduler.windowMinutes * 60_000;
    const status = missed ? (job.manualSchedule ? 'MISSED→REVIEW' : 'BACKLOG') : job.status.toUpperCase();
    print(`${status.padEnd(16)} ${job.date} ${job.time} ${job.timeZone || config.scheduler.timeZone} · ${safeConsoleText(job.hashtag, 60)} · ${safeTitle} · ID ${job.id}`);
    if (missed) print(job.manualSchedule ? '  Jadwal manual sudah terlewat; perlu pemeriksaan manual.' : '  Slot asli sudah terlewat; job dipertahankan sebagai backlog dan diproses FIFO saat Autopilot LIVE aktif.');
    if (job.status === 'needs_review' && job.lastError) print(`  Perlu pemeriksaan: ${safeConsoleText(job.lastError, 400)}`);
  }
  const local = getZonedParts(now, config.scheduler.timeZone);
  const todays = queue.data.jobs.filter(job => job.date === local.date && job.status !== 'cancelled' && job.manualSchedule !== true);
  print(`[LOCAL TIME] ${local.date} ${local.time} ${config.scheduler.timeZone}`);
  print(`[CAPACITY] ${todays.length}/${config.scheduler.slots.length} slot sudah dipesan untuk ${local.date}.`);
  for (const slot of inspectDailySlots(now, queue.data.jobs, config.scheduler)) {
    const end = getZonedParts(slot.slotEnd, config.scheduler.timeZone).time;
    const state = slot.status === 'expired' ? 'EXPIRED — dilewati'
      : slot.status === 'reserved' ? 'RESERVED — tidak dipakai ulang'
      : slot.status === 'active' ? `ACTIVE — bisa dipakai sampai sebelum ${end}`
      : 'UPCOMING — menunggu jam slot';
    print(`[SLOT] ${slot.time} ${state}`);
  }
}

function acquireAutopilotLock(config) {
  const file = assertProjectStoragePath(resolveFromRoot(config.scheduler.lockFile), 'scheduler.lockFile');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  let lockText = null;
  try {
    lockText = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (lockText !== null) {
    let lock;
    try {
      lock = JSON.parse(lockText);
    } catch {
      throw new Error('Lock autopilot ada tetapi rusak (' + file + '). Tidak dihapus otomatis; periksa apakah proses lain masih berjalan.');
    }
    if (!Number.isInteger(lock.pid) || lock.pid <= 0) {
      throw new Error('Lock autopilot tidak valid (' + file + '). Periksa secara manual sebelum menghapusnya.');
    }

    const pidState = inspectProcessLiveness(lock.pid);
    if (pidState === 'alive') {
      throw new Error('Autopilot sudah berjalan dengan PID ' + lock.pid + '. Hentikan proses tersebut sebelum menjalankan instance lain.');
    }
    if (pidState !== 'dead') {
      throw new Error('Tidak dapat memvalidasi PID lock ' + lock.pid + '; bukti dari procfs/ps tidak cukup, autopilot tidak dijalankan demi keamanan.');
    }

    // Do not quarantine a lock that another process replaced while PID checks ran.
    let currentLockText = null;
    try {
      currentLockText = fs.readFileSync(file, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (currentLockText !== null) {
      if (currentLockText !== lockText) {
        throw new Error('Lock autopilot berubah selama validasi PID. Tidak ada file yang dipindahkan; periksa instance aktif lalu coba lagi.');
      }
      const stale = file + '.stale-' + Date.now() + '-' + randomUUID();
      fs.renameSync(file, stale);
      print('[LOCK] PID ' + lock.pid + ' terkonfirmasi tidak aktif; lock lama dipindahkan ke ' + path.basename(stale) + '.');
    }
  }
  let descriptor;
  try {
    descriptor = fs.openSync(file, 'wx', 0o600);
    fs.writeFileSync(descriptor, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }) + '\n');
    fs.fsyncSync(descriptor);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Instance autopilot lain baru saja mengambil lock. Coba lagi setelah memeriksa proses aktif.');
    throw error;
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
  return file;
}

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function recoverInterruptedUploads(queue, config) {
  let changed = false;
  for (const job of queue.data.jobs) {
    if (job.status !== 'uploading') continue;
    job.status = 'needs_review';
    job.lastError = 'Terminal berhenti ketika request upload sedang berlangsung. Status di Instagram perlu diperiksa sebelum retry agar tidak terjadi posting duplikat.';
    job.interruptedAt = new Date().toISOString();
    changed = true;
  }
  if (changed) savePublishingQueue(queue, config);
}

async function refreshSavedReels(config) {
  if (config.discovery?.savedReels?.enabled !== true) {
    throw new Error('Saved Reels dinonaktifkan pada discovery.savedReels.enabled.');
  }
  const accountSafetyPath = assertProjectStoragePath(path.join(ROOT, 'data', 'instagram-account-safety.json'), 'accountSafetyState');
  const accountSafety = loadAccountSafetyState(accountSafetyPath);
  const safetyRemainingMs = accountSafety.pausedUntil - Date.now();
  if (safetyRemainingMs > 0) {
    throw new Error(`Global Account Safety Guard aktif untuk ${accountSafety.category || 'account/session safety'}; pemeriksaan Saved Reels manual ditahan ${Math.ceil(safetyRemainingMs / 1000)} detik lagi.`);
  }

  printAutopilotProgress('SAVED REELS REFRESH', 'Memeriksa daftar Saved Reels sekarang. Operasi read-only: tidak mengubah koleksi, queue, watcher state, atau memublikasikan konten.', config.scheduler.timeZone);
  const snapshot = await listInstagramSavedReels(config, ROOT);
  if (!snapshot) {
    throw new Error('Saved Reels belum tersedia. Pastikan session Python aktif, session.enabled=true, dan session.autoRestore=true.');
  }

  printAutopilotProgress(
    'SAVED REELS REFRESH',
    'Akun @' + (snapshot.authenticatedAs || 'akun aktif')
      + '; ' + snapshot.collectionCount + ' koleksi; '
      + snapshot.inspectedCount + ' item diperiksa; '
      + snapshot.resultCount + ' Reel valid; '
      + snapshot.skippedCount + ' item dilewati (status ' + snapshot.status + ').',
    config.scheduler.timeZone
  );

  if (!snapshot.results.length) print('[SAVED REELS] Tidak ada Reel tersimpan yang dapat ditampilkan.');
  snapshot.results.forEach((item, index) => {
    const username = item.username ? '@' + safeConsoleText(item.username, 30) : '@unknown';
    const title = safeConsoleText(item.title || item.caption || item.url, 140);
    const date = Number.isFinite(Number(item.timestamp))
      ? new Date(Number(item.timestamp) * 1000).toLocaleString('id-ID', { timeZone: config.scheduler.timeZone })
      : 'tanggal tidak tersedia';
    print(String(index + 1).padStart(2, '0') + '. ' + username + ' · ' + date + ' · ' + title);
    print('    ' + safeConsoleText(item.url, 220));
  });

  print('[SAVED REELS REFRESH] Selesai. Tidak ada item yang diunduh, dimasukkan ke antrean, atau dipublikasikan.');
  return snapshot;
}

async function runIdleMode(config) {
  print('\n[NEXORA IDLE MODE] Aktif. Tidak ada polling Instagram, discovery, watcher, download, atau upload.');
  print('[IDLE COMMANDS] refresh-reels | status | help | exit');
  print('[IDLE NOTE] Jadwal upload dan worker antrean juga berhenti selama mode ini aktif.');

  const rl = createInterface({ input, output, crlfDelay: Infinity });
  rl.setPrompt('nexora-idle> ');
  rl.on('SIGINT', () => {
    print('\n[IDLE] Ctrl+C diterima; keluar dari IDLE MODE.');
    rl.close();
  });

  try {
    rl.prompt();
    for await (const rawLine of rl) {
      const command = rawLine.trim().toLowerCase();
      if (['exit', 'quit', '0'].includes(command)) break;
      if (!command) {
        print('[IDLE] Menunggu perintah. Ketik help untuk bantuan.');
      } else if (command === 'help') {
        print('[IDLE COMMANDS] refresh-reels (baca daftar Saved Reels sekarang), status (status antrean lokal), exit (keluar).');
      } else if (command === 'status') {
        await runAutopilot(config, ['--status']);
      } else if (['refresh-reels', 'refresh reels', 'saved-reels refresh', 'reels refresh', 'check reels'].includes(command)) {
        try {
          await refreshSavedReels(config);
        } catch (error) {
          print('[IDLE ERROR] ' + safeConsoleText(error.message || error, 500));
        }
      } else {
        print('[IDLE] Perintah tidak dikenal. Ketik help.');
      }
      if (!rl.closed) rl.prompt();
    }
  } finally {
    rl.close();
    print('[NEXORA IDLE MODE] Berhenti. Tidak ada pekerjaan background yang perlu dihentikan.');
  }
}

async function runAutopilot(config, args = []) {
  if (args.includes('--saved-reels-backfill')) {
    if (args.length !== 1) throw new Error('--saved-reels-backfill tidak dapat digabung dengan mode Autopilot lain.');
    return runSavedReelsBackfill(config);
  }
  const queueDrain = args.includes('--queue-drain');
  if (queueDrain && args.some(argument => argument !== '--queue-drain')) {
    throw new Error('--queue-drain adalah mode satu-kali yang tidak dapat digabung dengan argumen lain.');
  }
  if (args.includes('--idle')) {
    if (args.some(argument => argument !== '--idle')) {
      throw new Error('--idle tidak dapat digabung dengan mode Autopilot lain.');
    }
    return runIdleMode(config);
  }
  if (args.includes('--status')) {
    const queue = loadPublishingQueue(config);
    printQueue(queue, config);
    return;
  }
  const once = args.includes('--once') || queueDrain;
  const queueOnly = args.includes('--queue-only') || queueDrain;
  const dryRun = args.includes('--dry-run') || args.includes('--prepare-only');
  const continuousAutopilot = !once && !queueOnly && !dryRun && !queueDrain;
  if (queueDrain && dryRun) throw new Error('--queue-drain tidak dapat berjalan dalam DRY RUN.');
  if (!dryRun) {
    const blockedBy = [];
    if (!queueDrain && config.scheduler.enabled !== true) blockedBy.push('scheduler.enabled=false');
    if (config.publish.enabled !== true) blockedBy.push('publish.enabled=false');
    if (blockedBy.length) return reportAutopilotLiveBlocked(config, args, blockedBy);
  }
  const onlyJobIndex = args.indexOf('--only-job');
  const onlyJobId = onlyJobIndex >= 0 ? String(args[onlyJobIndex + 1] || '') : null;
  if (onlyJobIndex >= 0 && (!/^[A-Za-z0-9-]{8,80}$/.test(onlyJobId || '') || !once || !queueOnly || dryRun)) {
    throw new Error('--only-job hanya menerima ID job valid pada queue-only --once.');
  }
  const permissionGateEnabled = refreshPermissionGateState(config);
  const pollArgIndex = args.indexOf('--poll-seconds');
  const pollSeconds = pollArgIndex >= 0 ? Number(args[pollArgIndex + 1]) : config.scheduler.pollIntervalSeconds;
  if (!Number.isInteger(pollSeconds) || pollSeconds < 5 || pollSeconds > 3600) throw new Error('--poll-seconds harus berupa bilangan bulat 5 sampai 3600.');
  const lockFile = acquireAutopilotLock(config);
  let queue;
  let history;
  let preparation = null;
  const continuousPreparation = !once && !queueOnly && !queueDrain;
  const accountSafetyStatePath = assertProjectStoragePath(path.join(ROOT, 'data', 'instagram-account-safety.json'), 'accountSafetyState');
  let accountSafetyState = createAccountSafetyState();
  let savedReelsWatchNextAt = 0;
  let stopping = false;
  let safetyStatePersistenceFailed = false;
  try {
    accountSafetyState = loadAccountSafetyState(accountSafetyStatePath);
    queue = loadPublishingQueue(config);
    history = loadDiscoveryHistory(config);
    reconcileAndMigrateQueue(queue, history, config, 'startup');
    if (continuousPreparation) preparation = loadPreparationState(config);
    recoverInterruptedUploads(queue, config);
    if (!dryRun && !permissionGateEnabled) releasePendingApprovalJobsForBypass(queue, config);
  } catch (error) {
    try { const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8')); if (lock.pid === process.pid) fs.rmSync(lockFile, { force: true }); } catch { /* Keep an untrusted lock for manual inspection. */ }
    throw error;
  }

  const applyAccountSafetyStop = (classification, source) => {
    accountSafetyState = {
      schemaVersion: 1,
      pausedUntil: getAccountSafetyPauseUntil(
        classification,
        Date.now(),
        accountSafetyState.pausedUntil
      ),
      source,
      category: classification.category,
      triggeredAt: new Date().toISOString()
    };
    savedReelsWatchNextAt = Math.max(savedReelsWatchNextAt, accountSafetyState.pausedUntil);

    try {
      saveAccountSafetyState(accountSafetyStatePath, accountSafetyState);
    } catch (error) {
      safetyStatePersistenceFailed = true;
      stopping = true;
      printAutopilotProgress(
        'ACCOUNT SAFETY STATE ERROR',
        'Jeda keselamatan tidak dapat disimpan. Autopilot dihentikan dan tidak akan melanjutkan request Instagram: ' + safeConsoleText(error.message, 400),
        config.scheduler.timeZone
      );
    }

    const waitMinutes = Math.ceil((accountSafetyState.pausedUntil - Date.now()) / 60_000);
    printAutopilotProgress(
      'GLOBAL ACCOUNT SAFETY PAUSE',
      `${source} memicu ${classification.category}. Request Instagram dan upload Autopilot dijeda minimal ${waitMinutes} menit; polling antrean lokal tetap berjalan.`,
      config.scheduler.timeZone
    );
  };
  if (accountSafetyState.pausedUntil > Date.now()) {
    savedReelsWatchNextAt = accountSafetyState.pausedUntil;
    printAutopilotProgress(
      'GLOBAL ACCOUNT SAFETY PAUSE',
      `Jeda tersimpan dari ${accountSafetyState.source || 'sumber tidak diketahui'} (${accountSafetyState.category}) masih aktif selama ${Math.ceil((accountSafetyState.pausedUntil - Date.now()) / 1000)} detik. Request Instagram dan upload ditahan; antrean lokal tetap diperiksa.`,
      config.scheduler.timeZone
    );
  }
  const publishDue = async ({ phase = 'before-discovery' } = {}) => {
    const remainingMs = accountSafetyState.pausedUntil - Date.now();
    if (safetyStatePersistenceFailed) {
      printAutopilotProgress('PUBLISH HOLD', 'Global Account Safety state gagal disimpan; publikasi ditahan.', config.scheduler.timeZone);
      return { accountSafetyStop: true, skipped: true, reason: 'account_safety_state_persistence_failed' };
    }
    if (remainingMs > 0) {
      printAutopilotProgress(
        'PUBLISH HOLD',
        'Upload ditahan oleh Global Account Safety Guard selama ' + Math.ceil(remainingMs / 1000) + ' detik lagi. Antrean lokal tetap dibaca.',
        config.scheduler.timeZone
      );
      return { accountSafetyStop: true, skipped: true, reason: 'account_safety_pause' };
    }

    if (continuousAutopilot && phase === 'before-discovery') {
      const backlogResult = await publishDueQueueJobs(config, queue, history, {
        onAccountSafetyStop: applyAccountSafetyStop,
        drainMissedQueued: true,
        minIntervalMs: DEFAULT_QUEUE_DRAIN_INTERVAL_MS
      });
      if (backlogResult.accountSafetyStop) return backlogResult;
    }

    return publishDueQueueJobs(config, queue, history, {
      onlyJobId,
      onAccountSafetyStop: applyAccountSafetyStop,
      drainAllQueued: queueDrain,
      minIntervalMs: DEFAULT_QUEUE_DRAIN_INTERVAL_MS
    });
  };
  const discover = ({ dryRun: prepareOnly }) => {
    if (safetyStatePersistenceFailed) {
      return { accountSafetyStop: true, source: 'safety_state_persistence_failed' };
    }
    if (accountSafetyState.pausedUntil > Date.now()) {
      return { accountSafetyStop: true, source: 'persisted_account_safety_pause' };
    }
    return discoverAndQueue(config, queue, history, {
      dryRun: prepareOnly,
      onAccountSafetyStop: applyAccountSafetyStop
    });
  };

  if (queueDrain) {
    printAutopilotProgress('MODE', 'QUEUE BACKLOG DRAIN LIVE: hanya job QUEUED yang diproses; jadwal asal diabaikan; jeda minimum 5 menit setelah setiap upaya upload selesai; Permission Gate mengikuti status ON/OFF.', config.scheduler.timeZone);
  } else if (dryRun) {
    printAutopilotProgress('MODE', 'DRY RUN aktif: pencarian, pemeriksaan izin, download, watermark, dan antrean persiapan berjalan; upload Instagram dimatikan.', config.scheduler.timeZone);
  } else {
    printAutopilotProgress('MODE', continuousAutopilot ? 'LIVE aktif: backlog QUEUED yang melewati jendela slot diperiksa dan diproses sebelum discovery; jeda backlog minimum 5 menit.' : 'LIVE aktif: pekerjaan queued yang jatuh tempo dapat dikirim ke Instagram.', config.scheduler.timeZone);
  }

  if (once) {
    try {
      await runAutopilotIteration({
        dryRun,
        publishDueJobs: publishDue,
        discover: queueOnly ? null : discover
      });
      if (dryRun) printAutopilotProgress('PUBLISH HOLD', 'Worker publikasi dilewati; pekerjaan yang sudah ada tidak disentuh oleh proses upload.', config.scheduler.timeZone);
      printQueue(queue, config);
      printAutopilotProgress('AUTOPILOT', 'Siklus satu-kali selesai.', config.scheduler.timeZone);
    } finally {
      try { const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8')); if (lock.pid === process.pid) fs.rmSync(lockFile, { force: true }); }
      catch (error) { print(`[WARN] Lock tidak dapat dibersihkan otomatis: ${error.message}`); }
    }
    return;
  }

  const stop = () => { stopping = true; print('\n[STOP] Menyelesaikan langkah aktif. Antrean tersimpan.'); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    print(`\n[AUTOPILOT] Berjalan terus-menerus. ${dryRun ? 'Mode DRY RUN: upload dimatikan.' : queueOnly ? 'Mode queue-only: discovery nonaktif.' : 'Persiapan konten dilakukan 3 jam sebelum setiap slot posting.'} Pemeriksaan jadwal setiap ${pollSeconds} detik.`);
    if (continuousPreparation) {
      const leadMinutes = config.scheduler.prepareLeadMinutes ?? 180;
      print(`[PRE-SLOT PREPARATION] AKTIF · H-${Math.floor(leadMinutes / 60)} jam; hashtag + Reels + metadata + download + watermark; Saved Reels ikut diperiksa bila diaktifkan.`);
      print('[PRE-SLOT WINDOWS] 09:00 → 06:00 · 12:00 → 09:00 · 18:00 → 15:00 Asia/Jakarta (mengikuti zona waktu scheduler).');
    }
    print(`[SLOTS] ${config.scheduler.slots.join(' · ')} ${config.scheduler.timeZone}; maksimal ${config.scheduler.slots.length} slot normal per hari; batas publikasi global ${config.scheduler.dailyPublishLimit ?? DEFAULT_DAILY_PUBLISH_LIMIT} per hari.`);
    if (continuousAutopilot) print('[AUTOPILOT BACKLOG] Job backlog lama direkonsiliasi dari slotHistory lalu dicoba lebih dahulu; jeda minimum 5 menit setelah setiap percobaan upload selesai.');
    print(`[WINDOW] Setiap slot aktif ${config.scheduler.windowMinutes} menit sejak jam slot; slot yang jendelanya tutup tidak akan dipakai ulang hari itu.`);
    if (dryRun) print('[DRY RUN] Tidak ada upload Instagram. Siklus H-3 hanya menyiapkan media dan job pending_approval.');
    const localNow = Date.now();
    const localParts = getZonedParts(localNow, config.scheduler.timeZone);
    print(`[LOCAL TIME] ${localParts.date} ${localParts.time} ${config.scheduler.timeZone}`);
    for (const slot of inspectDailySlots(localNow, queue.data.jobs, config.scheduler)) {
      const end = getZonedParts(slot.slotEnd, config.scheduler.timeZone).time;
      const detail = slot.status === 'expired' ? 'lewat — backlog dipertahankan, bukan dihapus'
        : slot.status === 'reserved' ? 'sudah terisi — tidak dipakai ulang'
        : slot.status === 'active' ? `aktif sampai ${end} — dapat dipakai sekarang`
        : 'belum tiba — menunggu';
      print(`[SLOT CHECK] ${slot.time}: ${detail}.`);
    }
    while (!stopping && !safetyStatePersistenceFailed) {
      queue = loadPublishingQueue(config);
      history = loadDiscoveryHistory(config);
      reconcileAndMigrateQueue(queue, history, config, 'continuous');
      if (stopping) break;
      const now = Date.now();
      const safetyRemainingMs = Math.max(0, accountSafetyState.pausedUntil - now);
      const preparationSlot = continuousPreparation && preparation && safetyRemainingMs === 0
        ? getDuePreparationSlot(now, {
            timeZone: config.scheduler.timeZone,
            slots: config.scheduler.slots,
            leadMinutes: config.scheduler.prepareLeadMinutes ?? 180,
            state: preparation.data,
            jobs: queue.data.jobs
          })
        : null;
      const iterationDiscovery = preparationSlot
        ? async options => {
            if (preparationSlot.existingJob) {
              upsertPreparationCycle(preparation.data, preparationSlot, {
                status: 'skipped_existing',
                now: Date.now(),
                jobId: preparationSlot.existingJob.id,
                reason: 'slot_already_reserved'
              });
              savePreparationState(preparation);
              printAutopilotProgress('PRE-SLOT SKIP', `${preparationSlot.slotKey} sudah memiliki job ${preparationSlot.existingJob.id.slice(0, 8)}; tidak mencari atau menambah duplikat.`, config.scheduler.timeZone);
              return 0;
            }

            upsertPreparationCycle(preparation.data, preparationSlot, { status: 'running', now: Date.now() });
            savePreparationState(preparation);
            printAutopilotProgress('PRE-SLOT START', `Memulai persiapan H-3 untuk slot ${preparationSlot.slotKey}; target hanya satu job pada slot ini.`, config.scheduler.timeZone);
            try {
              const result = await discoverAndQueue(config, queue, history, {
                ...options,
                dryRun,
                includeSavedReels: config.discovery.savedReels.enabled === true && config.discovery.savedReels.watchEnabled !== false,
                maxCandidatesOverride: 1,
                targetSlot: preparationSlot,
                onAccountSafetyStop: applyAccountSafetyStop
              });
              if (result?.accountSafetyStop || Date.now() < accountSafetyState.pausedUntil) {
                printAutopilotProgress('PRE-SLOT HOLD', `${preparationSlot.slotKey} dihentikan oleh Global Account Safety Guard; siklus tetap running agar dapat dilanjutkan sebelum slot.`, config.scheduler.timeZone);
                return result || { accountSafetyStop: true, source: 'preparation_account_guard' };
              }
              const preparedJob = queue.data.jobs.find(job =>
                job.slotKey === preparationSlot.slotKey
                && job.preparationCycleKey === preparationSlot.slotKey
                && job.status !== 'cancelled'
              );
              upsertPreparationCycle(preparation.data, preparationSlot, {
                status: preparedJob ? 'prepared' : 'empty',
                now: Date.now(),
                jobId: preparedJob?.id,
                reason: preparedJob ? 'media_prepared_and_queued' : 'no_eligible_candidate'
              });
              savePreparationState(preparation);
              printAutopilotProgress('PRE-SLOT COMPLETE', preparedJob
                ? `Job ${preparedJob.id.slice(0, 8)} siap untuk slot ${preparationSlot.slotKey}; tidak dipublikasikan sebelum waktu jadwal.`
                : `Tidak ada kandidat valid untuk ${preparationSlot.slotKey}; slot dibiarkan kosong tanpa publikasi paksa.`, config.scheduler.timeZone);
              return result;
            } catch (error) {
              const safety = classifyInstagramAccountSafetyError(error);
              if (safety.scope !== 'source') {
                applyAccountSafetyStop(safety, 'pre_slot_preparation');
                printAutopilotProgress('PRE-SLOT HOLD', `${preparationSlot.slotKey} ditahan oleh Global Account Safety Guard (${safety.category}).`, config.scheduler.timeZone);
                return { accountSafetyStop: true, source: 'pre_slot_preparation', safety };
              }
              upsertPreparationCycle(preparation.data, preparationSlot, {
                status: 'failed',
                now: Date.now(),
                reason: safeConsoleText(error.message, 240)
              });
              savePreparationState(preparation);
              printAutopilotProgress('PRE-SLOT ERROR', `${preparationSlot.slotKey}: ${safeConsoleText(error.message, 400)}. Siklus slot ini tidak diulang otomatis.`, config.scheduler.timeZone);
              return { preparationError: error.message };
            }
          }
        : null;
      await runAutopilotIteration({
        dryRun,
        publishDueJobs: publishDue,
        discover: iterationDiscovery
      });
      if (!stopping) {
        const remainingSafetyMs = Math.max(0, accountSafetyState.pausedUntil - Date.now());
        const scanWait = queueOnly
          ? 'nonaktif'
          : remainingSafetyMs > 0
            ? `ditahan Global Safety Guard ${Math.ceil(remainingSafetyMs / 1000)} detik lagi`
            : 'menunggu jendela persiapan H-3 untuk slot berikutnya';
        printAutopilotProgress('HEARTBEAT', `Proses aktif; polling antrean berikutnya ${pollSeconds} detik; persiapan konten ${scanWait}; Saved Reels diperiksa di dalam siklus H-3, bukan polling 60 detik.`, config.scheduler.timeZone);
        await sleep(pollSeconds * 1000);
      }
    }
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    try {
      const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      if (lock.pid === process.pid) fs.rmSync(lockFile, { force: true });
    } catch (error) { print(`[WARN] Lock tidak dapat dibersihkan otomatis: ${error.message}`); }
    print('[AUTOPILOT] Berhenti. Antrean dan file yang belum berhasil dipublikasikan tetap tersimpan.');
  }
}

async function getAvailableProviders(config) {
  const requested = config.download.provider === 'auto'
    ? config.download.providerOrder
    : [config.download.provider];
  const available = [];

  for (const provider of requested) {
    if (!['yt-dlp', 'gallery-dl'].includes(provider)) continue;
    if (await commandExists(provider)) available.push(provider);
  }
  return available;
}

function listFilesRecursive(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...listFilesRecursive(fullPath));
    else if (entry.isFile()) results.push(fullPath);
  }
  return results;
}

function makeDownloadArgs(provider, url, destination, config) {
  const maxSize = `${config.download.maxFileSizeMB}M`;
  if (provider === 'yt-dlp') {
    const args = [
      '--no-warnings',
      '--no-playlist',
      '--newline',
      '--restrict-filenames',
      '--max-filesize', maxSize,
      '--output', path.join(destination, '%(uploader)s', '%(title).120B [%(id)s].%(ext)s'),
      '--merge-output-format', 'mp4'
    ];
    if (!config.download.overwrite) args.push('--no-overwrites');
    if (config.download.writeThumbnail) args.push('--write-thumbnail');
    args.push('--write-info-json');
    if (config.download.quality === 'best') args.push('-f', 'bv*+ba/b');
    else if (['1080', '720', '480'].includes(String(config.download.quality))) {
      args.push('-f', `bv*[height<=${config.download.quality}]+ba/b[height<=${config.download.quality}]`);
    }
    args.push(url);
    return args;
  }

  const args = ['--directory', destination, '--no-mtime'];
  if (config.download.overwrite) args.push('--no-skip');
  args.push(url);
  return args;
}

async function publishDownloadedFiles(files, config, {
  requested = false,
  disabled = false,
  caption,
  sourceCaption = '',
  coverPath = '',
  yes = false,
  fromDownload = false
} = {}) {
  const { shouldUpload, automatic } = getDownloadPublishMode(config, { requested, disabled });
  if (!shouldUpload) return;

  if (config.publish.enabled !== true) {
    throw new Error('Upload setelah download diminta, tetapi publish.enabled=false di config.');
  }

  const videos = (files || []).filter(isInstagramUploadVideo);
  if (videos.length === 0) {
    print('[INFO] Tidak ada file video yang dapat diunggah. File foto dilewati.');
    return;
  }

  print(`\n[UPLOAD] ${videos.length} video siap dipublikasikan ke Instagram.`);
  if (automatic) print('[AUTO-UPLOAD] Mode otomatis aktif: publikasi dimulai tanpa konfirmasi.');
  if (!automatic && config.publish.confirmBeforeUpload && !yes) {
    if (!input.isTTY) {
      throw new Error('Konfirmasi upload memerlukan terminal interaktif. Jalankan kembali dengan --yes jika memang ingin memublikasikan video.');
    }
    const answer = (await askLine('Publikasikan video ke akun Instagram yang sedang login? (y/N): ')).toLowerCase();
    if (!['y', 'yes'].includes(answer)) {
      print('[CANCELLED] Upload dibatalkan. File hasil download tetap tersimpan.');
      return;
    }
  }

  let finalCaption = chooseUploadCaption({
    sourceCaption,
    overrideCaption: caption,
    defaultCaption: config.publish.defaultCaption,
    preserveSourceCaption: config.publish.preserveSourceCaption !== false
  });
  if (typeof caption !== 'string' && !finalCaption && input.isTTY && !automatic) {
    finalCaption = await askLine('Caption Instagram (Enter untuk tanpa caption): ');
  }
  if (finalCaption) print('[CAPTION] Caption dan hashtag sumber akan diteruskan ke postingan baru.');
  else print('[CAPTION] Tidak ada caption sumber; menggunakan caption default atau kosong.');

  for (const file of videos) {
    let uploadFile = file;
    const brandingEnabled = fromDownload && config.publish.branding?.enabled === true;

    if (brandingEnabled) {
      uploadFile = await renderXarvionexWatermark(file, config, ROOT, { print });
    }

    // Upload the edited output, never the raw source, when processing a download.
    await uploadInstagramVideo(uploadFile, config, ROOT, {
      caption: finalCaption,
      coverPath,
      print
    });

    // Destructive cleanup only starts after Instagram confirms a successful upload.
    // If rendering or upload throws, both the source and rendered output are retained.
    if (brandingEnabled) {
      const cleanupTargets = getPostUploadCleanupTargets(file, uploadFile, config.publish.branding);
      for (const target of cleanupTargets) {
        try {
          await fs.promises.rm(target, { force: true });
          print(`[CLEANUP] File dihapus setelah upload berhasil: ${path.basename(target)}`);
        } catch (error) {
          print(`[WARN] Upload berhasil, tetapi ${path.basename(target)} gagal dihapus: ${error.message}`);
        }
      }
      if (cleanupTargets.length === 0) print('[KEEP] File asli dan hasil edit dipertahankan sesuai konfigurasi.');
    }
  }
}

async function downloadOne(rawUrl, config, uploadOptions = {}) {
  const url = normalizeUrl(rawUrl, config);
  if (uploadOptions.permissionGateEvaluated !== true) {
    assertVideoPermissionForUse(config, url, 'download');
  }

  if (config.download.authenticatedFirst && config.session?.enabled && config.session?.useForDownloads) {
    let authenticatedFiles = null;
    try {
      authenticatedFiles = await downloadWithSavedSession(url, config, ROOT, print);
    } catch (error) {
      if (/PrivateMediaError|private account|akun privat/i.test(error.message) && config.safety.allowPrivateContent !== true) throw error;
      print(`[WARN] Download melalui sesi Instagram gagal: ${error.message}`);
      print('[INFO] Mencoba provider downloader publik sebagai fallback.');
    }
    if (authenticatedFiles?.files?.length) {
      print(`\n[OK] ${authenticatedFiles.files.length} file tersimpan melalui sesi Instagram.`);
      if (!uploadOptions.deferPublish) await publishDownloadedFiles(authenticatedFiles.files, config, { ...uploadOptions, sourceCaption: authenticatedFiles.caption, fromDownload: true });
      return uploadOptions.returnDetails ? {
        files: authenticatedFiles.files,
        caption: authenticatedFiles.caption || '',
        hashtags: authenticatedFiles.hashtags || [],
        metadataPath: authenticatedFiles.metadataPath || '',
        captionPath: authenticatedFiles.captionPath || '',
        sourceMetadata: authenticatedFiles.sourceMetadata || null
      } : authenticatedFiles.files;
    }
  }

  if (config.safety.allowPrivateContent !== true) {
    print('[NOTICE] Provider yt-dlp/gallery-dl hanya akan mencoba media yang dapat diakses tanpa login.');
  }

  let sessionSourceCaption = '';
  try {
    sessionSourceCaption = await fetchInstagramSourceCaption(url, config, ROOT);
  } catch (error) {
    print(`[WARN] Caption dari session Instagram tidak tersedia: ${error.message}`);
  }

  const providers = await getAvailableProviders(config);
  if (providers.length === 0) {
    throw new Error('Tidak menemukan yt-dlp atau gallery-dl. Jalankan instruksi instalasi di README.md.');
  }

  const destinationRoot = resolveFromRoot(config.download.directory);
  fs.mkdirSync(destinationRoot, { recursive: true });
  const taskDir = path.join(destinationRoot, new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(taskDir, { recursive: true });

  const pathname = new URL(url).pathname;
  const prefersGallery = /^\/p\//i.test(pathname);
  const ordered = config.download.provider === 'auto'
    ? [...providers].sort((a, b) => {
        if (prefersGallery) return (a === 'gallery-dl' ? -1 : 1) - (b === 'gallery-dl' ? -1 : 1);
        return (a === 'yt-dlp' ? -1 : 1) - (b === 'yt-dlp' ? -1 : 1);
      })
    : providers;

  let lastError;
  let downloadedFiles = null;
  let downloadedSourceCaption = '';
  for (const provider of ordered) {
    print(`\n[DOWNLOAD] Provider: ${provider}`);
    try {
      const args = makeDownloadArgs(provider, url, taskDir, config);
      const { stdout, stderr } = await execFile(provider, args, {
        timeout: config.download.timeoutMs,
        maxBuffer: 12 * 1024 * 1024,
        windowsHide: true
      });
      if (stdout?.trim()) print(stdout.trim());
      if (stderr?.trim()) print(stderr.trim());

      const allFiles = listFilesRecursive(taskDir);
      const metadataFiles = allFiles.filter(file => file.endsWith('.info.json'));
      let sourceCaption = '';
      for (const metadataFile of metadataFiles) {
        if (!sourceCaption) {
          try { sourceCaption = extractSourceCaption(JSON.parse(fs.readFileSync(metadataFile, 'utf8'))); }
          catch (error) { print(`[WARN] Metadata caption tidak dapat dibaca: ${error.message}`); }
        }
        await fs.promises.rm(metadataFile, { force: true }).catch(() => {});
      }
      const files = allFiles.filter(file => !file.endsWith('.info.json'));
      if (files.length === 0) throw new Error(`${provider} selesai tetapi tidak menghasilkan file.`);

      const tooLarge = files.filter(file => fs.statSync(file).size > config.download.maxFileSizeMB * 1024 * 1024);
      for (const file of tooLarge) fs.rmSync(file, { force: true });
      const validFiles = files.filter(file => fs.existsSync(file));

      if (validFiles.length === 0) {
        throw new Error('File hasil melebihi batas ukuran yang ditentukan.');
      }

      print(`\n[OK] ${validFiles.length} file tersimpan di:`);
      print(taskDir);
      validFiles.forEach(file => print(`  - ${path.relative(destinationRoot, file)} (${formatBytes(fs.statSync(file).size)})`));
      downloadedFiles = validFiles;
      downloadedSourceCaption = sourceCaption || sessionSourceCaption;
      break;
    } catch (error) {
      lastError = error;
      print(`[WARN] ${provider} gagal: ${error.message}`);
    }
  }

  if (!downloadedFiles) {
    throw new Error(`Semua provider gagal. Detail terakhir: ${lastError?.message || 'unknown error'}`);
  }
  // Keep publishing outside the provider fallback try/catch so a failed upload
  // never causes the same media to be downloaded or uploaded a second time.
  if (!uploadOptions.deferPublish) await publishDownloadedFiles(downloadedFiles, config, { ...uploadOptions, sourceCaption: downloadedSourceCaption, fromDownload: true });
  return uploadOptions.returnDetails ? { files: downloadedFiles, caption: downloadedSourceCaption || '' } : downloadedFiles;
}


async function chooseSearchResults(results, config) {
  if (!results.length || !config.target.downloadSelectedResults) return;
  const rl = createInterface({ input, output });
  try {
    const answer = (await rl.question('\nMasukkan nomor hasil yang akan di-download (contoh: 1,3 atau all; Enter untuk batal): ')).trim().toLowerCase();
    if (!answer) return;
    const indexes = parseSelection(answer, results.length, config.download.maxFilesPerTarget);
    const selected = indexes.map(index => results[index]);
    if (!selected.length) {
      print('Tidak ada nomor hasil yang valid.');
      return;
    }
    for (const item of selected.slice(0, config.download.maxFilesPerTarget)) {
      await downloadOne(item.url, config);
    }
  } finally {
    rl.close();
  }
}

async function runConfiguredTarget(config, { interactive = true } = {}) {
  let { kind, value, contentType } = config.target;
  if (!value?.trim()) {
    if (!interactive || !input.isTTY) {
      throw new Error('Target kosong. Isi target.value di config/config.json atau jalankan menu interaktif.');
    }
    value = await askLine('Target Instagram (keyword, #hashtag, @username, atau URL): ');
    if (!value) {
      print('[CANCELLED] Target tidak diisi.');
      return;
    }
    if (/^https:\/\/(?:www\.)?instagram\.com\//i.test(value)) kind = 'url';
    else if (value.startsWith('#')) kind = 'hashtag';
    else if (value.startsWith('@')) kind = 'username';
    else kind = 'keyword';
    config.target.kind = kind;
    config.target.value = value;
    saveConfig(config);
    print('[CONFIG] Target disimpan ke config/config.json.');
  }
  if (kind === 'url') {
    await downloadOne(value, config);
    return;
  }
  const results = await searchTarget(kind, value, contentType, config);
  if (interactive) await chooseSearchResults(results, config);
  return results;
}

function setNestedValue(object, dottedKey, rawValue) {
  const keys = dottedKey.split('.').filter(Boolean);
  if (!keys.length) throw new Error('Nama pengaturan kosong.');
  let current = object;
  for (const key of keys.slice(0, -1)) {
    if (!current[key] || typeof current[key] !== 'object' || Array.isArray(current[key])) {
      throw new Error(`Path konfigurasi tidak ditemukan: ${dottedKey}`);
    }
    current = current[key];
  }
  const lastKey = keys.at(-1);
  if (!(lastKey in current)) throw new Error(`Pengaturan tidak dikenal: ${dottedKey}`);
  let value;
  try { value = JSON.parse(rawValue); } catch { value = rawValue; }
  current[lastKey] = value;
}

function printHelp() {
  print(`\nNEXORA INSTAGRAM CLI v${APP_VERSION}

Perintah:
  npm start
      Buka menu interaktif.

  node src/cli.js auth login [username] [--provider auto|python] [--two-factor]
      Default memakai Python CAA; ini adalah jalur autentikasi yang didukung.

  node src/cli.js auth login [username] --provider node
      Jalur kompatibilitas opsional; memerlukan SDK Node yang dipasang terpisah.

  node src/cli.js auth node-login [username]
      Alias provider Node legacy opsional; tidak termasuk dependency utama.

  node src/cli.js auth status [--local] [--provider auto|node|python]
      Tampilkan kedua status session dan verifikasi provider aktif; --local bersifat offline.

  node src/cli.js auth import <path-session.json>
      Impor state Node legacy; memerlukan SDK opsional yang dipasang terpisah.

  node src/cli.js auth python-import <instagrapi-settings.json> [--replace]
      Impor settings/session instagrapi ke engine Python secara lokal; verifikasi terpisah.

  node src/cli.js auth logout [--local]
      Logout dan hapus session lokal. --local hanya menghapus salinan lokal.

  node src/cli.js auth diagnose [--probe]
      Periksa SDK Node opsional; diagnosis tetap berjalan tanpa SDK.

  node src/cli.js auth python-login [username] [--two-factor]
      Alias untuk login CAA Python; operasi media memakai session ini.

  node src/cli.js auth verify [--provider auto|node|python]
      Verifikasi provider aktif dari registry; gunakan --provider bila perlu memilih.
      Perintah ini tidak menjalankan password login.

  node src/cli.js auth python-status
      Periksa metadata session Python tanpa membaca isi session.

  node src/cli.js auth python-diagnose
      Periksa runtime Python dan versi instagrapi secara offline.

  node src/cli.js search <keyword|#hashtag|@username> [--type all|reel|post|profile]
      Cari tautan publik; pencarian @username memakai sesi jika tersedia.

  node src/cli.js permission status
      Tampilkan status gate, jumlah catatan izin, dan lokasi audit bypass.

  node src/cli.js permission disable
      Aktifkan owner debug bypass untuk Autopilot LIVE/queue-only; setiap bypass dicatat.
      Ini tidak memberi izin creator. Standalone download --upload tetap memiliki batas terpisah.

  node src/cli.js permission enable
      Aktifkan kembali pemeriksaan izin per Reel (default). Wajib sebelum approval job bypass.

  node src/cli.js permission approve <reel-url> --evidence <referensi> --by <owner>
      Catat attestasi owner atas bukti izin yang mencakup download, edit, watermark, dan repost.

  node src/cli.js permission revoke <reel-url>
      Cabut izin video; kandidat akan diblokir dari discovery berikutnya.

  node src/cli.js pipeline <instagram-reel-url>
      Download, watermark, jadwalkan, lalu jalankan worker upload otomatis.

  node src/cli.js autopilot
      Jalankan autopilot terus-menerus: discovery, download, edit, antrekan, dan upload terjadwal.

  node src/cli.js autopilot --once
      Jalankan satu siklus discovery dan proses hanya slot yang sudah jatuh tempo.

  node src/cli.js autopilot --dry-run [--once]
      Cari hashtag, periksa izin, download, pasang watermark, dan siapkan antrean.
      Upload dimatikan; job baru berstatus pending_approval. Tanpa --once, terminal tetap aktif.

  node src/cli.js autopilot --idle
      Pertahankan terminal aktif tanpa background request Instagram atau worker. Ketik refresh-reels untuk pemeriksaan manual.

  node src/cli.js saved-reels refresh
      Baca dan tampilkan daftar Saved Reels saat ini; read-only, tanpa download atau queue.

  node src/cli.js autopilot --status
      Lihat antrean posting dan kapasitas slot harian.

  node src/cli.js autopilot --queue-only [--poll-seconds 5]
      Proses antrean terjadwal tanpa discovery; polling dapat diatur untuk ketepatan jadwal.

  node src/cli.js queue
      Lihat seluruh antrean posting yang tersimpan.

  node src/cli.js queue ready
      Tampilkan job QUEUED yang siap dipilih untuk upload.

  node src/cli.js queue upload-now <full-job-id> --confirm
      Minta worker upload memproses job terpilih sekarang; Permission Gate dan validasi tetap berlaku.

  node src/cli.js queue add <edited.mp4> --raw <source.mp4> --source-url <reel-url> --after 5m [--caption \"teks\"] [--keep-files]
      Jadwalkan satu video lokal pada waktu bebas; jadwal disimpan di antrean persisten.

  node src/cli.js download <instagram-url> [url-lain...] [--no-upload] [--caption \"teks\"]
      Download video, edit watermark @xarvionex, lalu upload hasil edit secara otomatis.
      File mentah dihapus hanya setelah upload sukses; gunakan --no-upload untuk melewati publikasi.

  node src/cli.js upload <file-video> [--caption \"teks\"] [--cover <cover.jpg>] [--yes]
      Publikasikan file video lokal ke feed Instagram menggunakan session tersimpan.

  node src/cli.js target
      Jalankan target dari config/config.json.

  node src/cli.js config
      Tampilkan konfigurasi.

  node src/cli.js config set <path> <json-value>
      Ubah konfigurasi, contoh: config set target.value '"street photography"'.

  node src/cli.js doctor
      Jalankan pemeriksaan kesehatan NEXORA.

      Periksa Node.js, package, yt-dlp, gallery-dl, FFmpeg, dan session.

Panduan mode Autopilot dan worker:
  npm run autopilot:once
      Jalankan satu siklus LIVE, lalu proses CLI berakhir. Dalam menu npm start, aksi
      satu-siklus selesai akan mengembalikan tampilan ke CONTROL CENTER.

  npm run autopilot
      Jalankan discovery berkala dan worker upload terjadwal sampai Ctrl+C.

  npm run autopilot:idle
      Biarkan Control Center tetap hidup tanpa aktivitas background. Perintah manual: refresh-reels, status, help, exit.

  node src/cli.js autopilot --queue-only
      Jalankan worker LIVE untuk antrean yang sudah ada saja; tidak melakukan discovery.
      Worker memeriksa jadwal berkala sampai dihentikan dengan Ctrl+C.

  node src/cli.js autopilot --queue-only --once
      Periksa dan proses job antrean yang sudah jatuh tempo satu kali, tanpa discovery.

  node src/cli.js autopilot --saved-reels-backfill
      Pindai item Saved Reels yang sudah ada (hingga discovery.savedReels.limit), proses metadata,
      izin, download, watermark, dan masukkan kandidat lolos ke queue. Tidak melakukan upload.
      Permission Gate mengikuti status ON/OFF: ENABLED memeriksa izin per-Reel; DISABLED melewati seluruh pemeriksaan izin dan approval.

  node src/cli.js autopilot --queue-drain
      Proses semua job QUEUED sekarang tanpa menunggu scheduledAt, satu per satu.
      Jeda minimum 5 menit dihitung setelah setiap upaya upload selesai.
      Permission Gate mengikuti status ON/OFF: ENABLED berarti pemeriksaan izin ketat; DISABLED berarti semua pemeriksaan Gate dilewati dan pending approval dilepas. NEEDS_REVIEW tetap memerlukan pemeriksaan integritas/hasil upload.
      Mode ini dapat memublikasikan lebih awal daripada jadwal asal dan memerlukan konfirmasi menu.

Alur satu iterasi LIVE:
  1. Periksa job antrean yang sudah jatuh tempo.
  2. Jalankan discovery hashtag dan Saved Reels (kecuali mode queue-only).
  3. Deduplikasi dan validasi metadata, usia, relevansi, serta kebijakan izin.
  4. Download kandidat yang lolos, ambil caption/hashtag, lalu render watermark.
  5. Simpan job dan slot publikasi ke antrean lokal.
  6. Periksa kembali job yang sudah jatuh tempo. Upload hanya bila job, file, session,
     jadwal, dan pemeriksaan izin memenuhi syarat.

Status utama antrean:
  QUEUED          Job siap menunggu slot; belum berarti sudah diunggah.
  PENDING_APPROVAL Job menunggu pemeriksaan/approval yang diperlukan.
  UPLOADING       Worker sedang mengirim media ke Instagram.
  PUBLISHED       Upload telah dikonfirmasi berhasil.
  NEEDS_REVIEW    Perlu pemeriksaan manual; jangan mengulang upload sebelum status
                  publikasi di Instagram dipastikan.

Worker berjalan di perangkat lokal. Perangkat, terminal, koneksi internet, dan session
harus tersedia saat jadwal tiba. Mode LIVE dapat membuat postingan sungguhan. Gunakan
hanya konten milik sendiri atau yang memiliki izin publikasi eksplisit.

Contoh:
  node src/cli.js auth login arifi
  node src/cli.js auth status
  node src/cli.js search "street photography"
  node src/cli.js autopilot
  node src/cli.js autopilot --once
  node src/cli.js autopilot --dry-run
  node src/cli.js autopilot --dry-run --once
  node src/cli.js queue
  node src/cli.js search "@instagram"
  node src/cli.js download "https://www.instagram.com/reel/SHORTCODE/"
  node src/cli.js download "https://www.instagram.com/reel/SHORTCODE/" --no-upload
  node src/cli.js upload "downloads/instagram/video.mp4" --caption "Video saya"
`);
}

async function doctor(config) {
  print('\n[DOCTOR] Pemeriksaan dependensi');
  for (const command of ['yt-dlp', 'gallery-dl', 'ffmpeg', 'ffprobe', 'curl']) {
    const present = await commandExists(command);
    print(`${present ? '[OK]' : '[MISSING]'} ${command}`);
  }
  let legacySdkAvailable = false;
  try {
    await import('instagram-private-api');
    legacySdkAvailable = true;
    print('[OPTIONAL] instagram-private-api tersedia untuk kompatibilitas Node legacy.');
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND') {
      print('[OK] SDK Node legacy tidak dipasang; Python CAA adalah provider utama.');
    } else {
      print('[WARNING] SDK Node legacy gagal dimuat: ' + safeConsoleText(error.message, 160));
    }
  }
  print(`[OK] Node.js ${process.version}`);
  print(`[OK] Config ${CONFIG_PATH}`);
  print(`[OK] Download directory ${resolveFromRoot(config.download.directory)}`);
  const watermarkFile = resolveFromRoot(config.publish.branding.watermarkPath);
  const watermarkFont = resolveFromRoot(config.publish.branding.fontPath);
  print(`${fs.existsSync(watermarkFile) ? '[OK]' : '[MISSING]'} Watermark symbol asset: ${watermarkFile}`);
  print(`${fs.existsSync(watermarkFont) ? '[OK]' : '[MISSING]'} Watermark font: ${watermarkFont}`);
  const status = await getInstagramSessionStatus(config, ROOT);
  print(`${status.exists ? '[FOUND]' : '[NO SESSION]'} Legacy Node session: ${status.file}`);
  if (status.exists) {
    print(`  Updated: ${status.modifiedAt.toISOString()}; ${formatBytes(status.size)}`);
    if (!legacySdkAvailable) print('[WARNING] Session Node lama dipertahankan, tetapi tidak dapat divalidasi tanpa SDK opsional.');
  }
  const pythonSession = getPythonSessionPath(ROOT);
  print(`${fs.existsSync(pythonSession) ? '[FOUND]' : '[NO SESSION]'} Primary Python CAA session: ${pythonSession}`);
  try {
    const result = await execFile(process.env.NEXORA_PYTHON || (process.platform === 'win32' ? 'py' : 'python3'), ['--version'], { timeout: 5000 });
    print(`[OK] ${String(result.stdout || result.stderr).trim()}`);
  } catch {
    print('[MISSING] Python 3.11+ runtime or configured NEXORA_PYTHON');
  }
  print('[DOCTOR] Verifikasi dependency Python dan versi instagrapi:');
  try {
    const pythonDiagnosticCode = await runPythonAuth('diagnose');
    if (pythonDiagnosticCode !== 0) print('[WARNING] Provider Python belum siap; install python/requirements.txt pada virtualenv proyek.');
  } catch (error) {
    print(`[MISSING] Python provider tidak dapat dijalankan: ${safeConsoleText(error.message, 180)}`);
  }
}

async function handleAuthCommand(args, config, { interactive = true } = {}) {
  const action = (args[0] || 'status').toLowerCase();
  if (action === 'diagnose') {
    const withProbe = args.includes('--probe');
    const result = await diagnoseInstagramLogin(config, ROOT, { probe: withProbe });
    print('\n[AUTH DIAGNOSTICS] Pemeriksaan autentikasi Instagram');
    print(`[ENV] Node.js: ${result.nodeVersion} · ${result.platform}/${result.architecture}`);
    print(`[SDK] instagram-private-api: ${result.sdkVersion}`);
    print(`[SDK] App version: ${result.appVersion} · build code: ${result.appVersionCode}`);
    print(`[SDK] Login endpoint: ${result.loginEndpoint}`);
    print(`[SESSION] File lokal: ${result.sessionExists ? 'ditemukan' : 'belum ada'}`);
    print('[SECURITY] Diagnosis tidak membaca isi session dan tidak meminta atau mengirim username/password.');
    if (withProbe) {
      if (result.bootstrap?.keyAvailable) {
        print(`[PROBE] Launcher bootstrap: password-encryption key tersedia${result.bootstrap.attempted ? ' dari request baru' : ' dari state client'}.`);
        print('[PROBE] Ini hanya memvalidasi tahap launcher; belum mencoba autentikasi akun atau endpoint login.');
      } else {
        const detail = result.bootstrap?.summary || {};
        print(`[PROBE] Launcher bootstrap belum memberikan key. ${detail.statusCode ? `HTTP ${detail.statusCode} · ` : ''}${detail.route || '/api/v1/launcher/sync/'} · ${detail.errorType || detail.errorClass || 'unknown'}`);
        print('[PROBE] Password tidak dikirim dan session tidak diubah.');
      }
    } else {
      print('[INFO] Tambahkan --probe untuk satu request launcher/sync tanpa mengirim password.');
    }
    if (result.sdkVersion === '1.46.1' && result.appVersion === '222.0.0.13.114') {
      print('[WARNING] SDK menggunakan identitas aplikasi Android lama dan endpoint login legacy. Bootstrap launcher tidak memperbarui protokol login.');
      print('[WARNING] Jangan mengulang percobaan login berulang kali. Migrasi ke engine CAA perlu diuji secara terpisah karena format session tidak kompatibel.');
    }
    return;
  }
  if (action === 'login') {
    const requestedProvider = getRequestedAuthProvider(args);
    const provider = requestedProvider === 'auto' ? 'python' : requestedProvider;
    const suppliedUsername = getAuthUsername(args) || process.env.IG_USERNAME || '';
    if (!suppliedUsername && !interactive) {
      throw new Error('Embedded auth login memerlukan username atau IG_USERNAME pada environment aplikasi host; prompt terminal tidak tersedia.');
    }
    const username = suppliedUsername || await askLine('Instagram username: ');
    if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) throw new Error('Username Instagram tidak valid.');
    const twoFactor = args.includes('--two-factor');
    const migrateAppProfile = args.includes('--migrate-app-profile');

    const nodeStatus = await getInstagramSessionStatus(config, ROOT);
    const pythonSession = path.join(ROOT, 'auth_ig', 'instagrapi-settings.json');
    const hasPythonSession = fs.existsSync(pythonSession);

    // An explicitly selected provider is never silently replaced by the other provider.
    if (provider !== 'python' && nodeStatus.exists) {
      print('[AUTH] Memvalidasi session Node.js yang sudah ada...');
      try {
        const restored = await restoreInstagramSession(config, ROOT, { quiet: true, logger: print });
        if (restored?.user?.username?.toLowerCase() !== username.toLowerCase()) {
          throw new Error('Username session tidak cocok.');
        }
        await recordAuthSuccess(ROOT, { provider: 'node', username: restored.user.username, sessionFile: nodeStatus.file });
        print('[AUTH] Session Node.js valid; login baru dilewati.');
        return;
      } catch (error) {
        print('[AUTH] Session Node.js tidak valid atau identitas berbeda: ' + safeConsoleText(error.message, 180));
        print('[AUTH] Session tidak dihapus dan login ulang otomatis tidak dilakukan. Periksa dahulu atau gunakan provider lain secara eksplisit.');
        process.exitCode = 1;
        return;
      }
    }

    if (provider !== 'node' && hasPythonSession) {
      print('[AUTH] Memvalidasi session Python yang sudah ada...');
      const code = await runPythonAuth('verify', ['--username', username]);
      if (code === 0) {
        await recordAuthSuccess(ROOT, { provider: 'python', username, sessionFile: pythonSession });
        print('[AUTH] Session Python valid; login baru dilewati.');
      } else {
        print('[AUTH] Session Python gagal diverifikasi. Session dipertahankan; tidak ada login ulang otomatis.');
        process.exitCode = code || 1;
      }
      return;
    }

    if (provider === 'python') {
      if (!interactive && !process.env.IG_PASSWORD) {
        throw new Error('Embedded auth login memerlukan IG_PASSWORD pada secret environment aplikasi host.');
      }
      if (!interactive && twoFactor && !process.env.IG_VERIFICATION_CODE) {
        throw new Error('Embedded auth login 2FA memerlukan IG_VERIFICATION_CODE pada secret environment aplikasi host.');
      }
      print('[AUTH] Provider dipilih secara eksplisit: Python / instagrapi CAA.');
      const pythonArgs = ['login', username, ...(twoFactor ? ['--two-factor'] : []), ...(migrateAppProfile ? ['--migrate-app-profile'] : [])];
      const code = await runPythonAuth('login', pythonArgs, { IG_USERNAME: username });
      if (code === 0) {
        await recordAuthSuccess(ROOT, { provider: 'python', username, sessionFile: pythonSession });
        print('[AUTH] Provider aktif: Python.');
      } else {
        process.exitCode = code;
      }
      return;
    }

    if (provider === 'node') {
      if (!interactive) {
        throw new Error('Embedded mode tidak memulai login baru melalui Node legacy karena challenge Instagram dapat meminta prompt TTY. Gunakan Python CAA; session Node yang sudah ada tetap dapat diverifikasi.');
      }
      print('[AUTH] Provider dipilih secara eksplisit: Node.js / instagram-private-api.');
      const result = await loginInstagram(config, ROOT, username, { logger: print });
      await recordAuthSuccess(ROOT, { provider: 'node', username: result.username, sessionFile: config.session.file });
      print('[AUTH] Provider aktif: Node.js.');
      return;
    }

    return;
  }
  if (action === 'python-login') {
    const username=args.slice(1).find(v=>!v.startsWith('--'))||process.env.IG_USERNAME||'';
    if (!interactive && !username) {
      throw new Error('Embedded python-login memerlukan username atau IG_USERNAME pada environment aplikasi host.');
    }
    if (!interactive && !process.env.IG_PASSWORD) {
      throw new Error('Embedded python-login memerlukan IG_PASSWORD pada secret environment aplikasi host.');
    }
    if (!interactive && args.includes('--two-factor') && !process.env.IG_VERIFICATION_CODE) {
      throw new Error('Embedded python-login 2FA memerlukan IG_VERIFICATION_CODE pada secret environment aplikasi host.');
    }
    const code=await runPythonAuth('login',[...(username?[username]:[]),...(args.includes('--two-factor')?['--two-factor']:[])]);
    if(code===0) await recordAuthSuccess(ROOT,{provider:'python',username:username||process.env.IG_USERNAME||'unknown',sessionFile:path.join(ROOT,'auth_ig','instagrapi-settings.json')});
    if(code!==0) process.exitCode=code; return;
  }

  if (action === 'python-import') {
    if (!args[1]) throw new Error('Gunakan: auth python-import <instagrapi-settings.json> [--replace]');
    const source = path.isAbsolute(args[1]) ? args[1] : path.resolve(process.cwd(), args[1]);
    const pythonArgs = [source, ...(args.includes('--replace') ? ['--replace'] : [])];
    const code = await runPythonAuth('import-session', pythonArgs);
    if (code !== 0) process.exitCode = code;
    return;
  }
  if (action === 'verify' || action === 'python-verify') {
    const registry = await readAuthRegistry(ROOT);
    const nodeStatus = await getInstagramSessionStatus(config, ROOT);
    const pythonSession = path.join(ROOT, 'auth_ig', 'instagrapi-settings.json');
    const pythonSessionExists = fs.existsSync(pythonSession);
    const requested = action === 'python-verify' ? 'python' : getRequestedAuthProvider(args);
    const provider = resolveVerificationProvider({
      requested,
      activeProvider: registry?.active?.provider || null,
      nodeSessionExists: nodeStatus.exists,
      pythonSessionExists
    });
    if (!provider) {
      print('[SESSION] Tidak ada sesi Node.js atau Python untuk diverifikasi.');
      process.exitCode = 1;
      return;
    }
    if (provider === 'python') {
      const expectedUsername = registry?.active?.provider === 'python' ? registry.active.username : '';
      const code = await runPythonAuth('verify', expectedUsername ? ['--username', expectedUsername] : []);
      if (code === 0) {
        await recordAuthSuccess(ROOT, { provider: 'python', username: expectedUsername || 'unknown', sessionFile: pythonSession });
      } else {
        process.exitCode = code || 1;
      }
      return;
    }
    try {
      const restored = await restoreInstagramSession(config, ROOT, { quiet: true, logger: print });
      if (!restored?.user?.username) throw new Error('Session Node.js tidak mengembalikan identitas akun.');
      await recordAuthSuccess(ROOT, { provider: 'node', username: restored.user.username, sessionFile: nodeStatus.file });
      print('[OK] Session Node.js valid untuk @' + restored.user.username + '.');
    } catch (error) {
      print('[INVALID] Session Node.js: ' + safeConsoleText(error.message, 240));
      process.exitCode = 1;
    }
    return;
  }
  if (action === 'python-profile') {
    const username = args.slice(1).find(value => !value.startsWith('--')) || '';
    if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) {
      throw new Error('Gunakan: auth python-profile <username>');
    }
    const code = await runPythonAuth('profile', [username]);
    if (code !== 0) process.exitCode = code;
    return;
  }
  if (action === 'python-status' || action === 'python-diagnose') {
    const code = await runPythonAuth(action === 'python-status' ? 'status' : 'diagnose');
    if (code !== 0) process.exitCode = code;
    return;
  }
  if (action === 'node-login') {
    if (!interactive) throw new Error('Embedded mode tidak mendukung login baru melalui Node legacy; gunakan Python CAA untuk autentikasi non-interaktif.');
    const username = args[1] || process.env.IG_USERNAME || '';
    const result = await loginInstagram(config, ROOT, username, { logger: print });
    print(`[OK] Legacy Node login berhasil untuk @${result.username}; identitas akun tidak ditulis ke config yang dapat masuk Git.`);
    return;
  }
  if (action === 'import') {
    if (!args[1]) throw new Error('Gunakan: auth import <path-session.json>');
    const source = path.isAbsolute(args[1]) ? args[1] : path.resolve(process.cwd(), args[1]);
    const result = await importInstagramSession(source, config, ROOT, { logger: print });
    print(`[OK] Session aktif untuk @${result.user.username}; identitas akun tidak ditulis ke config yang dapat masuk Git.`);
    return;
  }
  if (action === 'status' || action === 'check') {
    const registry = await readAuthRegistry(ROOT);
    const nodeStatus = await getInstagramSessionStatus(config, ROOT);
    const pythonSession = path.join(ROOT, 'auth_ig', 'instagrapi-settings.json');
    const pythonSessionExists = fs.existsSync(pythonSession);
    if (registry?.active) {
      print('[AUTH] Provider terakhir terverifikasi: ' + registry.active.provider + ' · @' + registry.active.username + ' · ' + registry.active.verifiedAt);
    } else {
      print('[AUTH] Registry provider aktif belum tersedia.');
    }
    print('[NODE] Session: ' + (nodeStatus.exists ? 'tersedia · ' + nodeStatus.file + ' · ' + nodeStatus.modifiedAt.toISOString() : 'tidak ada'));
    const pythonStatusCode = await runPythonAuth('status').catch(() => 1);
    if (pythonStatusCode !== 0) print('[PYTHON] Status metadata tidak dapat dibaca; periksa instalasi Python.');
    const localOnly = args.includes('--local');
    if (localOnly) {
      print('[INFO] Pemeriksaan lokal saja; tidak ada request ke Instagram.');
      return;
    }
    let provider;
    try {
      provider = resolveVerificationProvider({
        requested: getRequestedAuthProvider(args),
        activeProvider: registry?.active?.provider || null,
        nodeSessionExists: nodeStatus.exists,
        pythonSessionExists
      });
    } catch (error) {
      print('[AMBIGUOUS] ' + error.message);
      process.exitCode = 2;
      return;
    }
    if (!provider) {
      print('[SESSION] Tidak ada session lokal. Impor session WB selfbot atau jalankan auth login.');
      return;
    }
    if (provider === 'python') {
      const expectedUsername = registry?.active?.provider === 'python' ? registry.active.username : '';
      const code = await runPythonAuth('verify', expectedUsername ? ['--username', expectedUsername] : []);
      if (code !== 0) process.exitCode = code || 1;
      else print('[OK] Session Python terverifikasi.');
      return;
    }
    try {
      const restored = await restoreInstagramSession(config, ROOT, { quiet: true, logger: print });
      if (!restored?.user?.username) throw new Error('Session Node.js tidak mengembalikan identitas akun.');
      await recordAuthSuccess(ROOT, { provider: 'node', username: restored.user.username, sessionFile: nodeStatus.file });
      print('[OK] Session Node.js valid untuk @' + restored.user.username);
    } catch (error) {
      print('[INVALID] Session Node.js: ' + safeConsoleText(error.message, 240));
      process.exitCode = 1;
    }
    return;
  }
  if (action === 'logout') {
    const localOnly = args.includes('--local');
    const pythonSession = getPythonSessionPath(ROOT);
    const nodeStatus = await getInstagramSessionStatus(config, ROOT);
    let removedAny = false;
    if (fs.existsSync(pythonSession)) {
      const pythonArgs = localOnly ? ['--local'] : [];
      const code = await runPythonAuth('logout', pythonArgs);
      if (code !== 0) {
        process.exitCode = code || 1;
        return;
      }
      removedAny = true;
      print('[OK] Python CAA session logged out and removed.');
    }
    if (nodeStatus.exists) {
      const result = await logoutInstagram(config, ROOT, { localOnly, logger: print });
      print(result.message);
      removedAny = true;
    }
    await clearAuthRegistry(ROOT);
    if (!removedAny) print('[SESSION] No Python or Node session file found.');
    else print('[AUTH] Active provider registry cleared.');
    return;
  }
  throw new Error('Gunakan: auth login [username] | auth python-login [username] [--two-factor] | auth python-import <path> [--replace] | auth python-status | auth python-diagnose | auth verify | auth status | auth import <path> | auth logout [--local]');
}

async function requestManualQueueUpload(args, config) {
  const jobId = args[1];
  if (!jobId || !/^[A-Za-z0-9-]{8,80}$/.test(jobId) || !args.includes('--confirm')) {
    throw new Error('Konfirmasi wajib. Gunakan: node src/cli.js queue upload-now <full-job-id> --confirm');
  }
  if (config.scheduler.enabled !== true) throw new Error('scheduler.enabled=false; jadwal upload tidak aktif.');
  if (config.publish.enabled !== true) throw new Error('publish.enabled=false; upload sekarang ditolak.');

  const queue = loadPublishingQueue(config);
  const job = queue.data.jobs.find(item => item.id === jobId);
  if (!job) throw new Error('Job tidak ditemukan. Salin UUID lengkap dari: node src/cli.js queue ready');
  if (job.status !== 'queued') {
    throw new Error(`Job tidak dapat dipaksa upload sekarang karena statusnya ${job.status}. Hanya job QUEUED yang bisa dipilih; pending_approval tidak dapat dilewati.`);
  }
  if (job.manualPublishRequestId || job.manualPublishRequestedAt) {
    throw new Error('Job sudah memiliki permintaan upload manual. Tunggu worker memprosesnya.');
  }

  const directory = assertProjectStoragePath(
    resolveFromRoot(config.scheduler.manualPublishRequestDir || './data/manual-publish-requests'),
    'scheduler.manualPublishRequestDir'
  );
  const request = createManualPublishRequest({ directory, jobId });
  print(`[MANUAL UPLOAD REQUEST] ${job.id} · ${safeConsoleText(job.title || job.url)}`);
  print('[MANUAL UPLOAD REQUEST] Permintaan tersimpan secara atomik; antrean produksi hanya akan diubah oleh worker pemegang lock.');

  try {
    await runAutopilot(config, ['--queue-only', '--once', '--only-job', job.id]);
    print('[MANUAL UPLOAD] Worker satu-kali selesai. Periksa status queue untuk hasil akhir.');
  } catch (error) {
    if (/Autopilot sudah berjalan dengan PID \d+/.test(error.message)) {
      print(`[MANUAL UPLOAD QUEUED] Worker aktif (${safeConsoleText(error.message, 180)}). Job akan diperiksa pada polling worker berikutnya.`);
      return request;
    }
    print(`[MANUAL UPLOAD PENDING] Permintaan ${request.requestId} tetap tersimpan; worker belum menyelesaikannya: ${safeConsoleText(error.message, 240)}`);
    throw error;
  }
  return request;
}

async function handleQueueCommand(args, config) {
  if (args[0] === 'add') return scheduleLocalUpload(args.slice(1), config);
  if (args[0] === 'ready') return printReadyQueue(loadPublishingQueue(config), config);
  if (args[0] === 'upload-now') return requestManualQueueUpload(args, config);
  if (args[0] === 'approve' || args[0] === 'reject') {
    if (args.length !== 2 || !args[1]) {
      throw new Error('Gunakan: node src/cli.js queue ' + args[0] + ' <full-job-id>');
    }
    const queue = loadPublishingQueue(config);
    if (args[0] === 'approve') {
      if (!refreshPermissionGateState(config)) throw new Error('Aktifkan Permission Gate terlebih dahulu sebelum menyetujui job.');
      const pendingJob = queue.data.jobs.find(item => item.id === args[1]);
      if (!pendingJob) throw new Error('Job tidak ditemukan. Gunakan UUID lengkap.');
      assertVideoPermissionForUse(config, pendingJob.url, 'queue_approve');
    }
    const job = args[0] === 'approve'
      ? approvePendingApprovalJob(queue.data.jobs, args[1])
      : rejectPendingApprovalJob(queue.data.jobs, args[1]);
    savePublishingQueue(queue, config);
    print(args[0] === 'approve'
      ? '[APPROVED] Job ' + job.id + ' masuk antrean publikasi pada ' + job.date + ' ' + job.time + '.'
      : '[REJECTED] Job ' + job.id + ' dibatalkan. File persiapan tetap disimpan.');
    return job;
  }
  if (args.length && args[0] !== '--status') {
    throw new Error('Gunakan: node src/cli.js queue [ready | --status | add ... | approve <full-job-id> | reject <full-job-id> | upload-now <full-job-id> --confirm]');
  }
  return printQueue(loadPublishingQueue(config), config);
}

function printMenuGuide(title) {
  const guides = {
    'DISCOVERY & SEARCH': [
      'Search Instagram menerima keyword, #hashtag, atau @username; tipe hasil dapat dibatasi ke Reel, post, profile, atau semua.',
      'Pencarian memakai sumber yang tersedia pada sesi dan konfigurasi. Hasil kosong tidak berarti seluruh Instagram tidak memiliki konten.',
      'Jalankan target memakai nilai target.kind, target.value, dan target.contentType dari config/config.json.',
      'Alur: masukkan query -> normalisasi jenis pencarian -> ambil hasil -> tampilkan pilihan hasil. Pencarian dapat mengirim request baca ke Instagram atau mesin pencari.'
    ],
    'MEDIA OPERATIONS': [
      'Download URL (simpan lokal) mengambil media dan metadata tanpa memublikasikan hasilnya.',
      'Download lalu publikasikan adalah operasi LIVE: video diproses sesuai konfigurasi, lalu dapat dikirim ke akun Instagram aktif.',
      'Upload video lokal memublikasikan file yang dipilih; periksa akun, file, caption, dan cover sebelum konfirmasi.',
      'Pipeline Reel menyiapkan media, metadata, caption, watermark, dan job persiapan sesuai aturan pipeline; periksa status job sebelum approval.',
      'Alur umum: validasi URL/path -> autentikasi/provider -> download atau baca file -> validasi video -> metadata/caption -> watermark bila berlaku -> simpan atau publikasikan.',
      'Gunakan hanya video milik sendiri atau yang memiliki izin publikasi. Download lokal dan upload LIVE adalah tindakan berbeda.'
    ],
    'ACCOUNT & SESSION': [
      'Login memakai Python CAA sebagai provider utama. Kredensial dimasukkan melalui prompt lokal dan jangan ditempel ke log atau chat.',
      'Status lokal dan metadata Python bersifat offline; verifikasi session aktif menghubungi Instagram.',
      'Diagnosis Python memeriksa runtime/dependency secara offline. Probe launcher melakukan request jaringan baca tanpa mengirim password.',
      'Import session menyalin file settings ke lokasi lokal; opsi replace menimpa session lokal yang sudah ada setelah konfirmasi.',
      'Logout lokal menghapus session tersimpan. Gunakan hanya setelah memastikan file session yang benar.'
    ],
    'PUBLISHING QUEUE': [
      'Lihat antrean untuk memeriksa status, jadwal, job ID, dan kapasitas slot.',
      'Tambahkan video lokal membutuhkan file hasil edit, file sumber, URL sumber, jeda jadwal, dan caption opsional.',
      'Approve hanya untuk job pending dengan UUID lengkap dan izin per-Reel yang valid. Reject membatalkan job tetapi file persiapan tetap dipertahankan.',
      'Status QUEUED berarti job tersimpan dan menunggu slot; bukan bukti bahwa Instagram sudah menerima upload.',
      'Worker LIVE mengambil job yang sudah jatuh tempo. Pastikan worker aktif pada waktu slot.',
      'queue ready menampilkan job QUEUED yang dapat dipilih. queue upload-now <UUID> --confirm meminta worker menangani satu job sekarang; perintah ini tidak mengedit queue ketika worker lain aktif.'
    ],
    'AUTOPILOT & SCHEDULER': [
      'Status antrean hanya membaca status job dan slot. Tidak menjalankan discovery atau upload.',
      'Dry-run satu siklus menjalankan discovery dan persiapan satu kali tanpa worker upload. Reel yang lolos kebijakan dapat benar-benar diunduh dan diberi watermark.',
      'Dry-run berkelanjutan mengulang discovery/persiapan dan tidak memublikasikan job.',
      'Queue-only LIVE satu siklus memproses antrean yang sudah ada satu kali, tanpa discovery baru. Konfirmasi PUBLISH tetap diperlukan dari menu.',
      'Queue-only LIVE berkelanjutan adalah worker untuk antrean yang sudah ada; tidak mencari Reel baru dan terus memeriksa jadwal sampai Ctrl+C.',
      'Autopilot LIVE satu siklus menjalankan satu iterasi: memproses job due, discovery, persiapan kandidat, lalu memeriksa job due lagi. Sesudah selesai, menu kembali.',
      'Kandidat selalu dideduplikasi dan metadata videonya divalidasi. Hashtag discovery melewati filter relevansi/usia; Saved Reels mengikuti kebijakan khusus yang saat ini melewati filter relevansi/usia. Pemeriksaan izin per-Reel adalah tahap terpisah.',
      'Saat job jatuh tempo, worker memeriksa izin per-Reel lagi. Jika Gate ENABLED dan izin tidak valid, job ditahan ke PENDING_APPROVAL; jika Gate DISABLED, seluruh pemeriksaan Gate dilewati dan bypass dicatat di audit lokal.',
      'Autopilot LIVE berkelanjutan memeriksa queue dan menjalankan hashtag discovery berkala. Saved Reels watcher sekarang memiliki polling independen sesuai discovery.savedReels.watchIntervalSeconds (30–900 detik), sehingga tetap berjalan ketika hashtag fallback tidak tersedia.',
      'Baseline watcher tetap sengaja tidak menganggap simpanan lama sebagai Reel baru. Gunakan pilihan 11 (Backfill Saved Reels) untuk memeriksa koleksi yang sudah tersimpan dan menyiapkan job tanpa upload; izin per-Reel mengikuti status Gate ON/OFF.',
      'Saat watcher mulai, daftar simpan yang sudah ada menjadi baseline. Reel baru yang terdeteksi diproses melalui pipeline Saved Reels; Permission Gate dan deduplikasi tetap berlaku.',
      'IDLE MODE mempertahankan terminal dan prompt manual, tetapi tidak menjalankan scheduler, upload, discovery, atau watcher. Jadwal upload berhenti selama IDLE MODE aktif.',
      'Perintah saved-reels refresh membaca daftar Saved Reels saat ini tanpa mengubah watcher baseline, queue, mengunduh, atau memublikasikan konten.',
      'Watcher memakai polling sesi Instagram, bukan webhook push. Ia hanya aktif pada Autopilot LIVE berkelanjutan; tidak aktif pada once, dry-run, atau queue-only.',
      'Perintah terminal: npm run autopilot:once (satu siklus), npm run autopilot (LIVE berkelanjutan), node src/cli.js autopilot --queue-only (worker queue-only), dan node src/cli.js autopilot --queue-only --once (queue-only satu kali).',
      'Kontrol setelan LIVE tersedia pada submenu 10: status, pengaktifan/pematian scheduler, publish, dan auto-upload. Pengaktifan semua kontrol memerlukan pengakuan QUEUE REVIEWED dan konfirmasi ENABLE LIVE; Permission Gate mengikuti status ON/OFF dan bukan syarat untuk mengaktifkan kontrol LIVE.',
      'Percobaan LIVE yang diblokir disimpan pada data/autopilot-control-audit.jsonl. Catatan tersebut hanya menunjukkan guard lokal NEXORA, bukan deteksi atau penalti dari Instagram.',
      'Pilihan 12 (Queue Backlog Drain LIVE) memproses semua job QUEUED tanpa menunggu scheduledAt, dengan jeda minimum 5 menit setelah setiap upaya upload selesai. Gate ENABLED mewajibkan izin per-Reel; Gate DISABLED melewati seluruh pemeriksaan Permission Gate.',
      'Queue Backlog Drain mengikuti status Permission Gate: ENABLED memeriksa izin per-Reel secara ketat; DISABLED melewati seluruh pemeriksaan Gate dan melepaskan pending_approval. publish.enabled, validasi media/path, cooldown, dan Global Account Safety Guard tetap berlaku.',
      'Job yang sukses melalui Backlog Drain ditandai backlogDrained sehingga slot kalender asal dilepas untuk penjadwalan berikutnya. Informasi tanggal/jadwal asal tetap disimpan pada job.',

      'Backfill Saved Reels mengambil semua item dalam snapshot koleksi saat ini (hingga discovery.savedReels.limit), memproses kandidat sesuai status Permission Gate, lalu menyimpan hasilnya ke queue. Proses backfill tidak melakukan upload.',
      'Queue Backlog Drain LIVE memproses semua job QUEUED tanpa menunggu scheduledAt, satu per satu dengan jeda minimum 5 menit setelah setiap upaya upload selesai. Gate ENABLED mewajibkan izin per-Reel; Gate DISABLED melewati seluruh aturan Permission Gate.',
      'PENDING_APPROVAL hanya tetap tertahan saat Gate ENABLED; saat Gate DISABLED, job dengan URL valid dilepas ke QUEUED. NEEDS_REVIEW tetap dikecualikan dan wajib diperiksa sebelum retry.',
      'Backlog drain dapat memublikasikan lebih cepat daripada jadwal asal. Gunakan hanya setelah meninjau queue dan memilih DRAIN QUEUE secara eksplisit; hentikan dengan Ctrl+C bila diperlukan.',
      'Slot default WIB: 09:00, 12:00, dan 18:00. Waktu upload tetap bergantung pada worker lokal, sesi aktif, koneksi, validasi job, dan kebijakan izin.',
      'LIVE dapat membuat postingan sungguhan. Dry-run tidak upload, tetapi bukan simulasi tanpa efek samping karena download/watermark dapat terjadi.'
    ],
    'AUTOPILOT LIVE CONTROL SETTINGS': [
      'Status menampilkan Permission Gate, scheduler.enabled, publish.enabled, dan download.uploadAfterDownload.',
      'Aktifkan semua kontrol hanya setelah memeriksa setiap job antrean dan memastikan izin repost yang diperlukan. Ketik QUEUE REVIEWED lalu ENABLE LIVE.',
      'Kontrol dapat diaktifkan atau dinonaktifkan secara terpisah dengan konfirmasi yang sesuai.',
      'Pengaktifan kontrol tidak menjalankan worker. Untuk mulai LIVE, kembali ke menu Autopilot, pilih mode yang dibutuhkan, lalu ketik PUBLISH.',
      'Nonaktifkan seluruh kontrol LIVE dengan pilihan DISABLE LIVE. Permission Gate tidak dapat dimatikan dari submenu ini.',
      'Riwayat LIVE yang tertahan oleh guard lokal disimpan di data/autopilot-control-audit.jsonl; itu bukan tanda deteksi atau penalti Instagram.'
    ],
    'PERMISSION GATE': [
      'Status menampilkan apakah pemeriksaan izin aktif, daftar izin per-Reel, serta lokasi audit bypass.',
      'Enable mengembalikan pemeriksaan izin per-Reel. Disable mengaktifkan owner debug bypass dan mencatat setiap bypass ke audit lokal.',
      'Approve mencatat attestasi dan referensi bukti izin; sistem tidak memverifikasi kebenaran bukti secara independen.',
      'Revoke mencabut catatan izin dan mencegah pemrosesan berikutnya ketika Gate aktif.',
      'Bypass adalah override operasional lokal, bukan persetujuan creator. Gunakan hanya untuk media milik sendiri atau yang sudah diizinkan.'
    ],
    'CONFIGURATION': [
      'Lihat konfigurasi untuk memeriksa nilai aktif yang dipakai CLI.',
      'Ubah satu pengaturan memakai dotted path dan nilai JSON. Contoh: publish.branding.opacity lalu 0.5.',
      'Perubahan divalidasi sebelum disimpan. Jika validasi gagal, konfigurasi lama tetap dipakai.',
      'config/config.json adalah file lokal; jangan memasukkan kredensial atau token ke konfigurasi yang akan dibagikan.'
    ],
    'DIAGNOSTICS & HEALTH': [
      'Doctor memeriksa dependency, runtime, asset watermark, dan lokasi session.',
      'Diagnosis Python dan autentikasi offline tidak melakukan publikasi.',
      'Probe launcher mengirim request jaringan baca; gunakan hanya saat memang perlu memeriksa konektivitas.',
      'Diagnosis dapat menunjukkan ketersediaan komponen, tetapi tidak menjamin endpoint Instagram akan menerima upload.'
    ],
    'REMOTE CONTROL API': [
      'Server API berjalan hanya pada 127.0.0.1 dan tetap aktif sampai dihentikan.',
      'Token harus disimpan dalam .env lokal. Jangan pernah commit, mengirim, atau mencetak token.',
      'API memakai allowlist tindakan dan autentikasi bearer; jangan mengekspos port langsung ke internet.',
      'Tindakan LIVE melalui API tetap dapat memublikasikan konten sungguhan.'
    ],
    'COMMAND REFERENCE': [
      'Command Reference berisi sintaks CLI, mode Autopilot, worker, dan contoh penggunaan.',
      'Pilih 10 dari Control Center atau ketik ? pada prompt utama untuk membaca panduan lengkap.'
    ]
  };
  const lines = guides[title];
  if (!lines) {
    printHelp();
    return;
  }
  print('\n[PANDUAN LENGKAP] ' + title);
  for (const line of lines) print('  - ' + line);
  print('\nKetik ? untuk membaca ulang panduan atau 0 untuk kembali.');
}

async function interactiveMenu(config) {
  let shouldExit = false;

  while (!shouldExit) {
    const rl = createInterface({ input, output });
    const pick = async (title, entries) => {
      while (true) {
        print('\n' + title);
        for (const entry of entries) print(entry);
        print('?. Panduan lengkap menu ini');
        const choice = (await rl.question('Pilih menu (? untuk panduan, 0 untuk kembali): ')).trim();
        if (choice !== '?') return choice;
        printMenuGuide(title);
      }
    };

    let action = null;
    let menuError = '';

    try {
      while (!action && !shouldExit && !menuError) {
      print('\n=== NEXORA INSTAGRAM CLI v' + APP_VERSION + ' ===');
      print('CONTROL CENTER');
      print('1. Discovery & Search');
      print('2. Media Operations');
      print('3. Account & Session');
      print('4. Publishing Queue');
      print('5. Autopilot & Scheduler');
      print('6. Permission Gate');
      print('7. Configuration');
      print('8. Diagnostics & Health');
      print('9. Remote Control API');
      print('10. Command Reference');
      print('?. Panduan lengkap seluruh kategori dan alur kerja');
      print('0. Keluar');

      const choice = (await rl.question('\nPilih menu (? untuk panduan, 0 untuk keluar): ')).trim();

      if (choice === '?') {
        printHelp();
        continue;
      }
      if (choice === '0') {
        shouldExit = true;
      } else if (choice === '1') {
        const sub = await pick('DISCOVERY & SEARCH', [
          '1. Search Instagram (keyword / hashtag / username)',
          '2. Jalankan target dari config/config.json',
          '0. Kembali'
        ]);
        if (sub === '1') {
          const keyword = (await rl.question('Keyword / hashtag / username: ')).trim();
          const type = (await rl.question('Tipe (all/reel/post/profile) [all]: ')).trim() || 'all';
          action = async () => {
            if (!keyword) throw new Error('Keyword tidak boleh kosong.');
            const kind = keyword.startsWith('#') ? 'hashtag' : keyword.startsWith('@') ? 'username' : 'keyword';
            const results = await searchTarget(kind, keyword, type, config);
            if (results.length) await chooseSearchResults(results, config);
          };
        } else if (sub === '2') {
          action = async () => runConfiguredTarget(config);
        }
      } else if (choice === '2') {
        const sub = await pick('MEDIA OPERATIONS', [
          '1. Download URL (simpan lokal, tanpa upload)',
          '2. Download URL lalu publikasikan (LIVE)',
          '3. Upload video lokal (LIVE)',
          '4. Pipeline Reel (download + watermark + pending approval)',
          '0. Kembali'
        ]);
        if (sub === '1') {
          const url = (await rl.question('URL Instagram: ')).trim();
          action = async () => {
            if (!url) throw new Error('URL Instagram tidak boleh kosong.');
            await downloadOne(url, config, { disabled: true });
          };
        } else if (sub === '2') {
          const url = (await rl.question('URL Instagram: ')).trim();
          const caption = await rl.question('Caption (Enter untuk kosong): ');
          const confirmation = (await rl.question('Ketik PUBLISH untuk mengirim postingan nyata: ')).trim();
          if (confirmation === 'PUBLISH') {
            action = async () => {
              if (!url) throw new Error('URL Instagram tidak boleh kosong.');
              await downloadOne(url, config, { requested: true, caption, yes: true });
            };
          } else {
            menuError = 'Publikasi dibatalkan; tidak ada upload yang dijalankan.';
          }
        } else if (sub === '3') {
          const videoPath = (await rl.question('Path file video: ')).trim();
          const caption = await rl.question('Caption (Enter untuk kosong): ');
          const confirmation = (await rl.question('Ketik PUBLISH untuk mengirim postingan nyata: ')).trim();
          if (confirmation === 'PUBLISH') {
            action = async () => {
              if (!videoPath) throw new Error('Path file video tidak boleh kosong.');
              await publishDownloadedFiles([videoPath], config, { requested: true, caption, yes: true });
            };
          } else {
            menuError = 'Publikasi dibatalkan; file lokal tidak diunggah.';
          }
        } else if (sub === '4') {
          const url = (await rl.question('URL Instagram Reel: ')).trim();
          action = async () => {
            if (!url) throw new Error('URL Reel tidak boleh kosong.');
            await runPipeline([url], config);
          };
        }
      } else if (choice === '3') {
        const sub = await pick('ACCOUNT & SESSION', [
          '1. Login Instagram (Python CAA)',
          '2. Status session lokal (offline)',
          '3. Verifikasi session aktif (request ke Instagram)',
          '4. Metadata session Python',
          '5. Diagnosis Python offline',
          '6. Import session/settings Python',
          '7. Logout session lokal',
          '0. Kembali'
        ]);
        if (sub === '1') {
          const username = (await rl.question('Instagram username: ')).trim();
          const twoFactor = (await rl.question('Akun memakai two-factor authentication? (y/N): ')).trim().toLowerCase() === 'y';
          action = async () => {
            if (!username) throw new Error('Username Instagram tidak boleh kosong.');
            await handleAuthCommand(['login', username, ...(twoFactor ? ['--two-factor'] : [])], config);
          };
        } else if (sub === '2') {
          action = async () => handleAuthCommand(['status', '--local'], config);
        } else if (sub === '3') {
          const confirmation = (await rl.question('Verifikasi dapat mengirim request baca ke Instagram. Ketik VERIFY: ')).trim();
          if (confirmation === 'VERIFY') action = async () => handleAuthCommand(['verify'], config);
          else menuError = 'Verifikasi session dibatalkan.';
        } else if (sub === '4') {
          action = async () => handleAuthCommand(['python-status'], config);
        } else if (sub === '5') {
          action = async () => handleAuthCommand(['python-diagnose'], config);
        } else if (sub === '6') {
          const sessionPath = (await rl.question('Path file instagrapi-settings.json: ')).trim();
          const replace = (await rl.question('Ganti session Python yang sudah ada? (y/N): ')).trim().toLowerCase() === 'y';
          const confirmation = replace ? (await rl.question('Ketik REPLACE SESSION untuk melanjutkan: ')).trim() : 'IMPORT';
          if (sessionPath && (!replace || confirmation === 'REPLACE SESSION')) {
            action = async () => handleAuthCommand(['python-import', sessionPath, ...(replace ? ['--replace'] : [])], config);
          } else {
            menuError = 'Import dibatalkan atau path session kosong.';
          }
        } else if (sub === '7') {
          const confirmation = (await rl.question('Logout lokal akan menghapus session tersimpan. Ketik LOGOUT: ')).trim();
          if (confirmation === 'LOGOUT') action = async () => handleAuthCommand(['logout', '--local'], config);
          else menuError = 'Logout dibatalkan; session tidak diubah.';
        }
      } else if (choice === '4') {
        const sub = await pick('PUBLISHING QUEUE', [
          '1. Lihat antrean dan jadwal',
          '2. Tambahkan video lokal ke antrean',
          '3. Approve job pending (wajib UUID lengkap + izin valid)',
          '4. Reject job pending (file tetap disimpan)',
          '5. Pilih job QUEUED lalu upload sekarang (LIVE)',
          '0. Kembali'
        ]);
        if (sub === '1') {
          action = async () => handleQueueCommand([], config);
        } else if (sub === '2') {
          const edited = (await rl.question('Path video hasil edit MP4: ')).trim();
          const raw = (await rl.question('Path video sumber: ')).trim();
          const sourceUrl = (await rl.question('URL Instagram Reel sumber: ')).trim();
          const delay = (await rl.question('Jadwalkan setelah (contoh 5m, 30s, 2h): ')).trim();
          const caption = await rl.question('Caption (Enter untuk kosong): ');
          const keepFiles = (await rl.question('Pertahankan file setelah upload sukses? (y/N): ')).trim().toLowerCase() === 'y';
          const confirmation = (await rl.question('Penjadwalan dapat memicu publikasi saat Autopilot LIVE aktif. Ketik SCHEDULE: ')).trim();
          if (confirmation === 'SCHEDULE') {
            action = async () => handleQueueCommand([
              'add', edited, '--raw', raw, '--source-url', sourceUrl, '--after', delay,
              ...(caption ? ['--caption', caption] : []), ...(keepFiles ? ['--keep-files'] : [])
            ], config);
          } else {
            menuError = 'Penjadwalan dibatalkan; antrean tidak diubah.';
          }
        } else if (sub === '5') {
          const queue = loadPublishingQueue(config);
          const ready = printReadyQueue(queue, config);
          const selection = (await rl.question('Nomor job (1-' + ready.length + ') atau UUID lengkap (Enter untuk batal): ')).trim();
          if (!selection) {
            menuError = 'Tidak ada job dipilih; antrean tidak diubah.';
          } else {
            const index = /^[0-9]+$/.test(selection) ? Number(selection) : 0;
            const selectedJob = Number.isSafeInteger(index) && index >= 1 && index <= ready.length
              ? ready[index - 1]
              : ready.find(job => job.id === selection);
            if (!selectedJob) {
              menuError = 'Pilihan tidak valid. Masukkan nomor urut pada daftar atau UUID lengkap; antrean tidak diubah.';
            } else {
              print(`[SELECTED JOB] #${String(ready.indexOf(selectedJob) + 1).padStart(2, '0')} · ${selectedJob.id}`);
              const confirmation = (await rl.question('Postingan nyata akan dikirim sekarang. Ketik PUBLISH NOW: ')).trim();
              if (confirmation === 'PUBLISH NOW') {
                action = async () => handleQueueCommand(['upload-now', selectedJob.id, '--confirm'], config);
              } else {
                menuError = 'Manual upload dibatalkan; job tidak diubah.';
              }
            }
          }
        } else if (sub === '3' || sub === '4') {
          const id = (await rl.question('UUID lengkap job: ')).trim();
          const verb = sub === '3' ? 'approve' : 'reject';
          const confirmation = (await rl.question('Ketik ' + (sub === '3' ? 'APPROVE' : 'REJECT') + ' untuk konfirmasi: ')).trim();
          if (id && confirmation === (sub === '3' ? 'APPROVE' : 'REJECT')) {
            action = async () => handleQueueCommand([verb, id], config);
          } else {
            menuError = 'Perubahan antrean dibatalkan.';
          }
        }
      } else if (choice === '5') {
        const sub = await pick('AUTOPILOT & SCHEDULER', [
          '1. Status antrean dan slot (baca saja)',
          '2. Dry-run satu siklus (persiapan tanpa upload)',
          '3. Dry-run berkelanjutan (Ctrl+C untuk berhenti; tanpa upload)',
          '4. Queue-only LIVE satu siklus (proses antrean; tanpa discovery)',
          '5. Queue-only LIVE berkelanjutan (worker antrean; tanpa discovery)',
          '6. Autopilot LIVE satu siklus (discovery + worker)',
          '7. Autopilot LIVE berkelanjutan (backlog terlewat + hashtag + Saved Reels)',
          '8. IDLE MODE (terminal aktif; tanpa background request)',
          '9. Refresh Saved Reels sekarang (read-only)',
          '10. Kontrol setelan LIVE (status, aktifkan/nonaktifkan manual)',
          '11. Backfill Saved Reels lama ke antrean (download + watermark; tidak upload)',
          '12. Queue Backlog Drain LIVE (job QUEUED; jeda 5 menit per upload)',
          '0. Kembali'
        ]);
        if (sub === '1') {
          action = async () => runAutopilot(config, ['--status']);
        } else if (sub === '2') {
          action = async () => runAutopilot(config, ['--dry-run', '--once']);
        } else if (sub === '3') {
          action = async () => runAutopilot(config, ['--dry-run']);
        } else if (sub === '8') {
          action = async () => runIdleMode(config);
        } else if (sub === '9') {
          action = async () => refreshSavedReels(config);
        } else if (sub === '11') {
          if (config.publish.enabled !== true || config.download.uploadAfterDownload !== true) {
            menuError = 'Aktifkan publish dan auto-upload melalui menu 5 > 10 sebelum backfill Saved Reels.';
          } else {
            const gateEnabled = refreshPermissionGateState(config);
            print('[BACKFILL] Mengambil daftar Saved Reels lama. Operasi ini hanya download, watermark, dan queue; tidak memublikasikan.');
            if (gateEnabled) {
              print('[PERMISSION GATE] ENABLED: hanya Reel dengan izin valid dan scope lengkap yang akan diproses.');
            } else {
              print('[PERMISSION BYPASS] DISABLED: pemeriksaan izin per-Reel dan approval dilewati; bypass dicatat ke audit lokal.');
            }
            const confirmation = (await rl.question('Backfill menyiapkan download, watermark, dan queue; tidak memublikasikan. Ketik PREPARE BACKFILL: ')).trim();
            if (confirmation === 'PREPARE BACKFILL') {
              action = async () => runAutopilot(config, ['--saved-reels-backfill']);
            } else {
              menuError = 'Backfill dibatalkan; tidak ada media atau queue yang diubah.';
            }
          }
        } else if (sub === '12') {
          if (config.publish.enabled !== true) {
            menuError = 'Queue Backlog Drain membutuhkan publish.enabled=true; aktifkan melalui menu 5 > 10.';
          } else {
            const gateEnabled = refreshPermissionGateState(config);
            print('[QUEUE DRAIN WARNING] Mode ini mengabaikan waktu slot dan memproses semua job QUEUED satu per satu.');
            if (gateEnabled) {
              print('[PERMISSION GATE] ENABLED: setiap Reel wajib memiliki izin valid dan scope publikasi yang lengkap. Job tanpa izin tetap ditahan.');
              print('[QUEUE DRAIN WARNING] Pending approval dan needs review tetap dikecualikan saat Gate ENABLED.');
            } else {
              print('[PERMISSION BYPASS] DISABLED: seluruh pemeriksaan izin per-Reel dan approval yang dikelola Permission Gate dilewati; setiap bypass dicatat ke audit lokal.');
              print('[QUEUE DRAIN WARNING] Job pending_approval akan dilepas ke QUEUED oleh owner override. Validasi file, publish.enabled, cooldown, dan Global Account Safety Guard tetap berjalan.');
            }
            print('[QUEUE DRAIN WARNING] Jeda minimum 5 menit dimulai setelah setiap upaya upload selesai. Ini bukan jaminan bebas rate-limit Instagram.');
            const confirmation = (await rl.question('Untuk memproses backlog sekarang, ketik DRAIN QUEUE: ')).trim();
            if (confirmation === 'DRAIN QUEUE') {
              action = async () => runAutopilot(config, ['--queue-drain']);
            } else {
              menuError = 'Queue Backlog Drain dibatalkan; tidak ada upload yang dimulai.';
            }
          }
        } else if (sub === '10') {
          printAutopilotControlStatus(config);
          const controlChoice = await pick('AUTOPILOT LIVE CONTROL SETTINGS', [
            '1. Lihat status kontrol dan riwayat guard lokal',
            '2. Aktifkan seluruh kontrol LIVE (scheduler + publish + auto-upload)',
            '3. Aktifkan scheduler saja',
            '4. Aktifkan publish saja',
            '5. Aktifkan auto-upload setelah download saja',
            '6. Nonaktifkan seluruh kontrol LIVE',
            '7. Nonaktifkan scheduler saja',
            '8. Nonaktifkan publish saja',
            '9. Nonaktifkan auto-upload setelah download saja',
            '0. Kembali'
          ]);

          if (controlChoice === '1') {
            action = async () => printAutopilotControlStatus(config);
          } else if (controlChoice === '2') {
            const gateEnabled = refreshPermissionGateState(config);
            print(gateEnabled
              ? '[LIVE ARM] Permission Gate ENABLED: seluruh izin per-Reel tetap wajib saat LIVE.'
              : '[LIVE ARM] Permission Gate DISABLED: semua pemeriksaan izin/approval dilewati sesuai owner override.');
            const review = (await rl.question('Pastikan antrean sudah ditinjau sesuai mode Gate saat ini. Ketik QUEUE REVIEWED: ')).trim();
            const confirmation = review === 'QUEUE REVIEWED'
              ? (await rl.question('Ini mengaktifkan scheduler, publish, dan auto-upload. Ketik ENABLE LIVE: ')).trim()
              : '';
            if (review === 'QUEUE REVIEWED' && confirmation === 'ENABLE LIVE') {
              const nextConfig = setAllAutopilotControls(config, true);
              action = async () => commitAutopilotControlChange(config, nextConfig, {
                type: 'controls_armed',
                reason: 'manual_control_center_enable_live'
              });
            } else {
              menuError = 'Pengaktifan LIVE dibatalkan; semua pengaman tetap pada status sebelumnya.';
            }
          } else if (['3', '4', '5', '7', '8', '9'].includes(controlChoice)) {
            const map = {
              '3': { key: 'scheduler', enabled: true, token: 'ENABLE SCHEDULER' },
              '4': { key: 'publish', enabled: true, token: 'ENABLE PUBLISH' },
              '5': { key: 'uploadAfterDownload', enabled: true, token: 'ENABLE AUTO-UPLOAD' },
              '7': { key: 'scheduler', enabled: false, token: 'DISABLE SCHEDULER' },
              '8': { key: 'publish', enabled: false, token: 'DISABLE PUBLISH' },
              '9': { key: 'uploadAfterDownload', enabled: false, token: 'DISABLE AUTO-UPLOAD' }
            };
            const selected = map[controlChoice];
            const confirmation = (await rl.question('Konfirmasi perubahan ' + selected.key + '. Ketik ' + selected.token + ': ')).trim();
            if (confirmation === selected.token) {
              const nextConfig = setAutopilotControl(config, selected.key, selected.enabled);
              action = async () => commitAutopilotControlChange(config, nextConfig, {
                type: 'control_changed',
                setting: selected.key,
                enabled: selected.enabled,
                reason: 'manual_control_center'
              });
            } else {
              menuError = 'Perubahan kontrol dibatalkan; konfigurasi tidak berubah.';
            }
          } else if (controlChoice === '6') {
            const confirmation = (await rl.question('Scheduler, publish, dan auto-upload akan dimatikan. Ketik DISABLE LIVE: ')).trim();
            if (confirmation === 'DISABLE LIVE') {
              const nextConfig = setAllAutopilotControls(config, false);
              action = async () => commitAutopilotControlChange(config, nextConfig, {
                type: 'controls_disarmed',
                reason: 'manual_control_center_disable_live'
              });
            } else {
              menuError = 'Penonaktifan LIVE dibatalkan; konfigurasi tidak berubah.';
            }
          }
        } else if (['4', '5', '6', '7'].includes(sub)) {
          const confirmation = (await rl.question('Mode LIVE dapat memublikasikan video ke Instagram. Ketik PUBLISH: ')).trim();
          if (confirmation === 'PUBLISH') {
            const args = sub === '4'
              ? ['--queue-only', '--once']
              : sub === '5'
                ? ['--queue-only']
                : sub === '6'
                  ? ['--once']
                  : [];
            action = async () => runAutopilot(config, args);
          } else {
            menuError = 'Autopilot LIVE dibatalkan; worker publikasi tidak dijalankan.';
          }
        }
      } else if (choice === '6') {
        const sub = await pick('PERMISSION GATE', [
          '1. Status dan daftar izin video',
          '2. Aktifkan Permission Gate',
          '3. Nonaktifkan Permission Gate (DEBUG BYPASS)',
          '4. Catat attestasi izin creator untuk satu Reel',
          '5. Cabut izin Reel',
          '0. Kembali'
        ]);
        if (sub === '1') {
          action = async () => handlePermissionCommand(['status'], config);
        } else if (sub === '2') {
          action = async () => handlePermissionCommand(['enable'], config);
        } else if (sub === '3') {
          print('[WARNING] DEBUG BYPASS melewati seluruh pemeriksaan izin dan approval milik Permission Gate di semua workflow CLI.');
          const confirmation = (await rl.question('Gunakan hanya untuk konten milik sendiri/berizin. Ketik DISABLE GATE: ')).trim();
          if (confirmation === 'DISABLE GATE') action = async () => handlePermissionCommand(['disable'], config);
          else menuError = 'Permission Gate tetap aktif.';
        } else if (sub === '4') {
          const url = (await rl.question('URL Instagram Reel: ')).trim();
          const evidence = (await rl.question('Referensi bukti persetujuan creator: ')).trim();
          const owner = (await rl.question('Owner/attestor ID: ')).trim();
          const confirmation = (await rl.question('Attestasi ini mencakup download, edit, watermark, dan repost. Ketik ATTEST: ')).trim();
          if (url && evidence && owner && confirmation === 'ATTEST') {
            action = async () => handlePermissionCommand(['approve', url, '--evidence', evidence, '--by', owner], config);
          } else {
            menuError = 'Attestasi izin dibatalkan atau datanya belum lengkap.';
          }
        } else if (sub === '5') {
          const url = (await rl.question('URL Instagram Reel: ')).trim();
          const confirmation = (await rl.question('Pencabutan izin akan memblokir pemrosesan berikutnya. Ketik REVOKE: ')).trim();
          if (url && confirmation === 'REVOKE') action = async () => handlePermissionCommand(['revoke', url], config);
          else menuError = 'Pencabutan izin dibatalkan.';
        }
      } else if (choice === '7') {
        const sub = await pick('CONFIGURATION', [
          '1. Lihat seluruh konfigurasi',
          '2. Ubah satu pengaturan (path + JSON value)',
          '0. Kembali'
        ]);
        if (sub === '1') {
          action = async () => print(JSON.stringify(config, null, 2));
        } else if (sub === '2') {
          const dottedPath = (await rl.question('Path pengaturan (contoh publish.branding.opacity): ')).trim();
          const rawValue = await rl.question('Nilai baru (format JSON, contoh true / 0.5 / "720"): ');
          action = async () => {
            const nextConfig = JSON.parse(JSON.stringify(config));
            setNestedValue(nextConfig, dottedPath, rawValue);
            validateConfig(nextConfig);
            Object.assign(config, nextConfig);
            saveConfig(config);
            print('[CONFIG] ' + dottedPath + ' berhasil diperbarui dan divalidasi.');
          };
        }
      } else if (choice === '8') {
        const sub = await pick('DIAGNOSTICS & HEALTH', [
          '1. Doctor (dependensi, assets, session, runtime)',
          '2. Diagnosis provider Python offline',
          '3. Diagnosis autentikasi offline',
          '4. Probe launcher sekali (network request, tanpa mengirim password)',
          '0. Kembali'
        ]);
        if (sub === '1') {
          action = async () => doctor(config);
        } else if (sub === '2') {
          action = async () => handleAuthCommand(['python-diagnose'], config);
        } else if (sub === '3') {
          action = async () => handleAuthCommand(['diagnose'], config);
        } else if (sub === '4') {
          const confirmation = (await rl.question('Probe menghubungi endpoint launcher Instagram tanpa password. Ketik PROBE: ')).trim();
          if (confirmation === 'PROBE') action = async () => handleAuthCommand(['diagnose', '--probe'], config);
          else menuError = 'Probe dibatalkan.';
        }
      } else if (choice === '9') {
        const sub = await pick('REMOTE CONTROL API', [
          '1. Jalankan server API lokal (127.0.0.1)',
          '0. Kembali'
        ]);
        if (sub === '1') {
          print('[SECURITY] Server hanya bind ke 127.0.0.1; jangan expose port langsung ke internet.');
          print('[SECURITY] Token harus tersedia di .env dan tidak boleh dibagikan.');
          const confirmation = (await rl.question('Server berjalan sampai dihentikan dengan Ctrl+C. Ketik START SERVER: ')).trim();
          if (confirmation === 'START SERVER') {
            action = async () => startRemoteControlServer({ root: ROOT, token: REMOTE_CONTROL_TOKEN });
          } else {
            menuError = 'Remote Control API tidak dijalankan.';
          }
        }
      } else if (choice === '10') {
        action = async () => printHelp();
      } else {
        menuError = 'Pilihan menu tidak dikenal.';
      }
      }
    } catch (error) {
      if (error?.name === 'AbortError' || error?.code === 'ERR_USE_AFTER_CLOSE') {
        shouldExit = true;
      } else {
        menuError = error.message || String(error);
      }
    } finally {
      rl.close();
    }

    if (shouldExit) break;
    if (menuError) {
      print('[MENU] ' + safeConsoleText(menuError, 320));
      continue;
    }
    if (action) {
      print('\n[MENU ACTION] Menjalankan aksi yang dipilih. Menu akan kembali setelah aksi selesai.');
      try {
        await action();
      } catch (error) {
        print('[MENU ERROR] ' + safeConsoleText(error.message || error, 500));
      }
      print('\n[MENU RETURN] Aksi selesai. Kembali ke CONTROL CENTER.');
    }
  }
}
async function dispatchCommand(command, args, config, { interactive = true } = {}) {
  if (!command) {
    if (interactive) return interactiveMenu(config);
    throw new Error('Nama command wajib diisi untuk penggunaan embedded NEXORA.');
  }
  if (command === 'help' || command === '--help' || command === '-h') return printHelp();
  if (command === 'remote-control-server') return startRemoteControlServer({ root: ROOT, token: REMOTE_CONTROL_TOKEN });
  if (command === 'config:set') {
    if (args.length < 2) throw new Error('Gunakan: config:set <path> <json-value>');
    setNestedValue(config, args[0], args.slice(1).join(' '));
    saveConfig(config);
    print(`[OK] Pengaturan ${args[0]} berhasil disimpan.`);
    return;
  }
  if (command === 'config') {
    if (args[0] === 'set') {
      if (args.length < 3) throw new Error('Gunakan: config:set <path> <json-value>');
      setNestedValue(config, args[1], args.slice(2).join(' '));
      saveConfig(config);
      print(`[OK] Pengaturan ${args[1]} berhasil disimpan.`);
      return;
    }
    print(JSON.stringify(config, null, 2));
    return;
  }
  if (command === 'doctor') return doctor(config);
  if (command === 'auth') return handleAuthCommand(args, config, { interactive });
  if (command === 'permission') return handlePermissionCommand(args, config);
  if (command === 'target') return runConfiguredTarget(config, { interactive });
  if (command === 'pipeline') return runPipeline(args, config);
  if (command === 'autopilot') return runAutopilot(config, args);
  if (command === 'saved-reels') {
    if (!['refresh', 'check', 'list'].includes(String(args[0] || 'refresh').toLowerCase())) {
      throw new Error('Gunakan: node src/cli.js saved-reels refresh');
    }
    return refreshSavedReels(config);
  }
  if (command === 'queue') return handleQueueCommand(args, config);
  if (command === 'download') {
    if (args.includes('--no-upload') && args.includes('--upload')) {
      throw new Error('Pilih salah satu: --no-upload atau --upload, jangan keduanya.');
    }
    const disableAutoUpload = args.includes('--no-upload');
    const uploadAfterDownload = args.includes('--upload');
    const yes = args.includes('--yes');
    const captionIndex = args.indexOf('--caption');
    const coverIndex = args.indexOf('--cover');
    const caption = captionIndex >= 0 ? args[captionIndex + 1] ?? '' : undefined;
    const coverPath = coverIndex >= 0 ? args[coverIndex + 1] ?? '' : '';
    const urls = args.filter((value, index) => {
      if (['--upload', '--no-upload', '--yes'].includes(value)) return false;
      if (value === '--caption' || value === '--cover') return false;
      if (captionIndex >= 0 && index === captionIndex + 1) return false;
      if (coverIndex >= 0 && index === coverIndex + 1) return false;
      return true;
    });
    if (!urls.length) throw new Error('Gunakan: node src/cli.js download <instagram-url> [--no-upload]');
    const downloaded = [];
    for (const url of urls) {
      downloaded.push(await downloadOne(url, config, {
        requested: uploadAfterDownload,
        disabled: disableAutoUpload,
        caption,
        coverPath,
        yes
      }));
    }
    return downloaded;
  }
  if (command === 'upload') {
    const yes = args.includes('--yes');
    const captionIndex = args.indexOf('--caption');
    const coverIndex = args.indexOf('--cover');
    const caption = captionIndex >= 0 ? args[captionIndex + 1] ?? '' : undefined;
    const coverPath = coverIndex >= 0 ? args[coverIndex + 1] ?? '' : '';
    const filePath = args.find((value, index) => !value.startsWith('--')
      && !(captionIndex >= 0 && index === captionIndex + 1)
      && !(coverIndex >= 0 && index === coverIndex + 1));
    if (!filePath) throw new Error('Gunakan: node src/cli.js upload <file-video> [--caption "teks"] [--cover cover.jpg]');
    return publishDownloadedFiles([filePath], config, {
      requested: true,
      caption,
      coverPath,
      yes
    });
  }
  if (command === 'search') {
    if (!args.length) throw new Error('Gunakan: node src/cli.js search <keyword>');
    let contentType = config.target.contentType || 'all';
    const typeIndex = args.indexOf('--type');
    if (typeIndex !== -1) {
      contentType = args[typeIndex + 1] || 'all';
      args.splice(typeIndex, 2);
    }
    const query = args.join(' ');
    const kind = query.startsWith('#') ? 'hashtag' : query.startsWith('@') ? 'username' : 'keyword';
    const results = await searchTarget(kind, query, contentType, config);
    if (interactive) await chooseSearchResults(results, config);
    return results;
  }

  printHelp();
  process.exitCode = 2;
}

function isPublishingCommand(command, args = [], config = {}) {
  if (['upload', 'pipeline', 'target'].includes(command)) return true;
  if (command === 'autopilot') {
    return !args.includes('--dry-run') && !args.includes('--prepare-only') && !args.includes('--status');
  }
  if (command === 'queue') return ['add', 'approve', 'upload-now'].includes(String(args[0] || '').toLowerCase());
  if (command === 'permission') return ['approve', 'disable', 'off'].includes(String(args[0] || '').toLowerCase());
  if (command === 'download') {
    if (args.includes('--no-upload')) return false;
    return args.includes('--upload') || config.download?.uploadAfterDownload === true;
  }
  if (command === 'config' || command === 'config:set') {
    const key = command === 'config:set' ? args[0] : args[1];
    return ['permission.enabled', 'publish.enabled', 'download.uploadAfterDownload', 'scheduler.enabled'].includes(String(key || ''));
  }
  return false;
}

const EMBEDDED_COMMANDS = Object.freeze([
  'help', 'doctor', 'auth', 'permission', 'target', 'pipeline', 'autopilot',
  'saved-reels', 'queue', 'download', 'upload', 'search', 'config', 'config:set'
]);

/**
 * Execute an existing NEXORA command inside the current Node.js process.
 * Calls are serialized because the legacy command handlers share config,
 * logger, and process state. Interactive Control Center and the remote HTTP
 * listener are deliberately excluded from embedded mode.
 */
export function executeNexoraCommand(command, args = [], options = {}) {
  if (typeof command !== 'string' || !command.trim()) {
    return Promise.reject(new TypeError('command harus berupa string non-kosong.'));
  }
  if (!Array.isArray(args) || args.some(value => typeof value !== 'string')) {
    return Promise.reject(new TypeError('args harus berupa array string.'));
  }
  if (!EMBEDDED_COMMANDS.includes(command)) {
    return Promise.reject(new Error('Command tidak tersedia dalam embedded mode: ' + command));
  }
  if (command === 'remote-control-server') {
    return Promise.reject(new Error('Embedded NEXORA tidak boleh membuat server HTTP kedua. Gunakan server milik aplikasi host.'));
  }
  if (command === 'autopilot' && !args.includes('--once') && !args.includes('--status')) {
    return Promise.reject(new Error('Embedded NEXORA hanya menerima siklus Autopilot satu-kali. Jadwalkan pemanggilan dari aplikasi host; jangan menahan proses server dengan worker kontinu.'));
  }
  if (options.logger !== undefined && typeof options.logger !== 'function') {
    return Promise.reject(new TypeError('options.logger harus berupa function.'));
  }

  const execute = async () => {
    const previousConfigPath = CONFIG_PATH;
    const previousOutputSink = outputSink;
    const previousExitCode = process.exitCode;
    const logs = [];
    const runId = randomUUID().slice(0, 8);
    const startedAt = Date.now();
    const allowPublishing = options.allowPublishing === true;

    try {
      if (options.configPath !== undefined) {
        if (typeof options.configPath !== 'string' || !options.configPath.trim()) {
          throw new TypeError('options.configPath harus berupa path relatif di dalam checkout NEXORA.');
        }
        CONFIG_PATH = assertProjectStoragePath(
          path.resolve(ROOT, options.configPath),
          'embedded.configPath'
        );
      }

      if (options.loadEnvFile === true) {
        dotenv.config({ path: path.join(ROOT, '.env'), quiet: true, override: false });
      }

      outputSink = line => {
        logs.push(line);
        try { options.logger?.(line, { command, runId }); } catch { /* Host logger errors must not break NEXORA operations. */ }
      };
      process.exitCode = undefined;

      const config = loadConfig();
      if (!allowPublishing && isPublishingCommand(command, args, config)) {
        throw new Error(
          'Operasi ini berpotensi membuat atau mengirim publikasi. Panggil bridge.execute(..., { allowPublishing: true }) hanya setelah aplikasi host memperoleh konfirmasi eksplisit.'
        );
      }
      print(`[BRIDGE RUN START] id=${runId} command=${formatCommandForLog(command, args)} pid=${process.pid}`);
      const data = await dispatchCommand(command, [...args], config, { interactive: false });
      const exitCode = Number.isInteger(process.exitCode) ? process.exitCode : 0;
      print(`[BRIDGE RUN END] id=${runId} exit=${exitCode} duration=${Date.now() - startedAt}ms`);
      return {
        ok: exitCode === 0,
        command,
        args: [...args],
        exitCode,
        runId,
        durationMs: Date.now() - startedAt,
        data: data ?? null,
        logs
      };
    } catch (error) {
      error.nexora = {
        command,
        runId,
        durationMs: Date.now() - startedAt,
        logs
      };
      throw error;
    } finally {
      CONFIG_PATH = previousConfigPath;
      outputSink = previousOutputSink;
      process.exitCode = previousExitCode;
    }
  };

  const queued = commandQueue.then(execute, execute);
  commandQueue = queued.then(() => undefined, () => undefined);
  return queued;
}

async function main() {
  if (process.env.NEXORA_CONFIG_PATH) {
    CONFIG_PATH = assertProjectStoragePath(path.resolve(process.env.NEXORA_CONFIG_PATH), 'config/config.json');
  }
  dotenv.config({ path: path.join(ROOT, '.env'), quiet: true, override: false });
  REMOTE_CONTROL_TOKEN = takeRemoteControlToken();
  const config = loadConfig();
  const [command, ...args] = process.argv.slice(2);
  runStarted = true;
  process.once('exit', code => {
    if (!runStarted) return;
    const elapsedMs = Date.now() - RUN_STARTED_AT;
    output.write(formatTerminalLine(`[RUN END] id=${RUN_ID} exit=${code} duration=${elapsedMs}ms`) + '\n');
  });
  const commandSummary = formatCommandForLog(command || 'interactive', args);
  print(`[RUN START] id=${RUN_ID} command=${commandSummary} pid=${process.pid}`);
  return dispatchCommand(command, args, config, { interactive: true });
}

const isMainModule = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  main().catch(error => fail(error.message));
}

