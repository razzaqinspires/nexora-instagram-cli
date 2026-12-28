import fs from 'node:fs';
import path from 'node:path';

const CONTROL_KEYS = new Set(['scheduler', 'publish', 'uploadAfterDownload']);

export function getAutopilotControlSnapshot(config) {
  return {
    permissionGate: config?.permission?.enabled === true,
    scheduler: config?.scheduler?.enabled === true,
    publish: config?.publish?.enabled === true,
    uploadAfterDownload: config?.download?.uploadAfterDownload === true
  };
}

function cloneConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new TypeError('Konfigurasi Autopilot harus berupa object.');
  }
  return JSON.parse(JSON.stringify(config));
}

export function setAutopilotControl(config, key, enabled) {
  if (!CONTROL_KEYS.has(key)) {
    throw new Error('Kontrol tidak dikenal. Gunakan scheduler, publish, atau uploadAfterDownload.');
  }
  if (typeof enabled !== 'boolean') {
    throw new TypeError('Status kontrol harus boolean.');
  }
  if (enabled && config?.permission?.enabled !== true) {
    throw new Error('Permission Gate wajib ENABLED sebelum kontrol LIVE dapat diaktifkan.');
  }

  const next = cloneConfig(config);
  if (key === 'scheduler') next.scheduler.enabled = enabled;
  if (key === 'publish') next.publish.enabled = enabled;
  if (key === 'uploadAfterDownload') next.download.uploadAfterDownload = enabled;
  return next;
}

export function setAllAutopilotControls(config, enabled) {
  if (typeof enabled !== 'boolean') {
    throw new TypeError('Status kontrol harus boolean.');
  }
  if (enabled && config?.permission?.enabled !== true) {
    throw new Error('Permission Gate wajib ENABLED sebelum seluruh kontrol LIVE dapat diaktifkan.');
  }

  const next = cloneConfig(config);
  next.scheduler.enabled = enabled;
  next.publish.enabled = enabled;
  next.download.uploadAfterDownload = enabled;
  return next;
}

export function createAutopilotControlEvent(config, {
  type,
  at = new Date().toISOString(),
  mode = null,
  reason = null,
  setting = null,
  enabled = null
} = {}) {
  if (typeof type !== 'string' || !type.trim()) {
    throw new TypeError('Jenis event Autopilot wajib diisi.');
  }
  return {
    schemaVersion: 1,
    type,
    at,
    mode,
    reason,
    setting,
    enabled,
    controls: getAutopilotControlSnapshot(config)
  };
}

export function appendAutopilotControlAudit(filePath, event) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new TypeError('Path audit Autopilot wajib diisi.');
  }
  if (!event || event.schemaVersion !== 1 || typeof event.type !== 'string') {
    throw new TypeError('Event audit Autopilot tidak valid.');
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(path.dirname(filePath), 0o700);
  } catch {
    // Directory mode changes are not supported on every platform.
  }
  if (fs.existsSync(filePath)) {
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error('File audit Autopilot harus berupa file reguler, bukan symlink.');
    }
  }

  const descriptor = fs.openSync(filePath, 'a', 0o600);
  try {
    fs.writeSync(descriptor, JSON.stringify(event) + '\n', null, 'utf8');
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // File mode changes are not supported on every platform.
  }
}

export function readAutopilotControlAudit(filePath, limit = 100) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    throw new RangeError('Limit audit harus 1 sampai 1000.');
  }
  if (!fs.existsSync(filePath)) return [];

  const stat = fs.lstatSync(filePath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error('File audit Autopilot harus berupa file reguler, bukan symlink.');
  }

  const lines = fs.readFileSync(filePath, 'utf8').split(/\\r?\\n/).filter(Boolean).slice(-limit);
  const events = [];
  for (const line of lines) {
    try {
      const event = JSON.parse(line);
      if (event?.schemaVersion === 1 && typeof event.type === 'string') events.push(event);
    } catch {
      // Ignore an incomplete/corrupt line and keep valid audit entries readable.
    }
  }
  return events;
}
