const URL_PATTERN = /^https:\/\/(?:www\.)?instagram\.com\/reel\/[A-Za-z0-9_-]+\/?$/i;
const REQUIRED_SCOPES = ['download', 'edit', 'watermark', 'repost'];

export function normalizePermissionUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (url.protocol !== 'https:' || !['instagram.com', 'www.instagram.com'].includes(url.hostname.toLowerCase())
      || url.username || url.password || url.port || url.search || url.hash
      || !URL_PATTERN.test(url.toString())) return null;
    return `https://www.instagram.com/reel/${url.pathname.split('/')[2]}/`;
  } catch {
    return null;
  }
}

export function validatePermissionRecord(record, now = Date.now()) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { approved: false, reason: 'invalid_record' };
  const url = normalizePermissionUrl(record.url);
  if (!url) return { approved: false, reason: 'invalid_url' };
  if (record.status !== 'approved') return { approved: false, reason: record.status === 'revoked' ? 'revoked' : 'not_approved' };
  if (typeof record.evidence !== 'string' || record.evidence.trim().length < 8) return { approved: false, reason: 'missing_evidence_reference' };
  if (typeof record.approvedBy !== 'string' || !record.approvedBy.trim()) return { approved: false, reason: 'missing_owner_attestation' };
  if (!Array.isArray(record.scopes) || REQUIRED_SCOPES.some(scope => !record.scopes.includes(scope))) return { approved: false, reason: 'scope_incomplete' };
  if (record.expiresAt !== null && record.expiresAt !== undefined) {
    const expiry = Date.parse(record.expiresAt);
    if (!Number.isFinite(expiry) || expiry <= now) return { approved: false, reason: 'expired' };
  }
  return { approved: true, reason: 'explicit_video_permission', url };
}

export function findVideoPermission(records, url, now = Date.now()) {
  const normalized = normalizePermissionUrl(url);
  if (!normalized || !Array.isArray(records)) return { approved: false, reason: 'no_permission_record' };
  const record = records.find(item => normalizePermissionUrl(item?.url) === normalized);
  if (!record) return { approved: false, reason: 'no_permission_record' };
  return validatePermissionRecord(record, now);
}

export function validatePermissionStore(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.records) || data.records.length > 10000) {
    throw new Error('Permission store tidak valid: records harus berupa array maksimal 10000 entri.');
  }
  const seen = new Set();
  for (const record of data.records) {
    const url = normalizePermissionUrl(record?.url);
    if (!url || seen.has(url)) throw new Error('Permission store berisi URL Reel tidak valid atau duplikat.');
    seen.add(url);
    if (!['pending', 'approved', 'rejected', 'revoked'].includes(record.status)) throw new Error('Status permission tidak dikenal.');
  }
  return { schemaVersion: 1, records: data.records };
}


/** Return true unless the config explicitly disables the gate. */
export function isPermissionGateEnabled(config) {
  const enabled = config?.permission?.enabled;
  if (enabled === undefined) return true;
  if (typeof enabled !== 'boolean') throw new TypeError('permission.enabled harus berupa boolean.');
  return enabled;
}
