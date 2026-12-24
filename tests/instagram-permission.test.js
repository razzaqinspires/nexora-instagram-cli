import test from 'node:test';
import assert from 'node:assert/strict';
import { findVideoPermission, isPermissionGateEnabled, normalizePermissionUrl, validatePermissionRecord, validatePermissionStore } from '../src/instagram-permission.js';

const url = 'https://www.instagram.com/reel/AbCd123/';

test('normalizes only canonical Instagram Reel URLs', () => {
  assert.equal(normalizePermissionUrl('https://instagram.com/reel/AbCd123'), url);
  assert.equal(normalizePermissionUrl('https://instagram.com/p/AbCd123/'), null);
  assert.equal(normalizePermissionUrl('http://instagram.com/reel/AbCd123/'), null);
});

test('fails closed when no explicit video permission exists', () => {
  assert.deepEqual(findVideoPermission([], url), { approved: false, reason: 'no_permission_record' });
  assert.equal(validatePermissionRecord({ url, status: 'pending' }).approved, false);
});

test('requires evidence reference, owner attestation, all reuse scopes, and unexpired permission', () => {
  const valid = { url, status: 'approved', evidence: 'creator-email-2026-12-16', approvedBy: 'owner', scopes: ['download', 'edit', 'watermark', 'repost'], expiresAt: '2099-01-01T00:00:00.000Z' };
  assert.equal(validatePermissionRecord(valid).approved, true);
  assert.equal(validatePermissionRecord({ ...valid, scopes: ['download', 'repost'] }).reason, 'scope_incomplete');
  assert.equal(validatePermissionRecord({ ...valid, evidence: '' }).reason, 'missing_evidence_reference');
  assert.equal(validatePermissionRecord({ ...valid, expiresAt: '2000-01-01T00:00:00.000Z' }).reason, 'expired');
});

test('validates persistent permission store and rejects duplicate Reel records', () => {
  assert.equal(validatePermissionStore({ records: [] }).schemaVersion, 1);
  assert.throws(() => validatePermissionStore({ records: [{ url, status: 'pending' }, { url: url + '?x=1', status: 'pending' }] }));
});


test('permission gate defaults on for old configs and only explicit false enables bypass', () => {
  assert.equal(isPermissionGateEnabled({}), true);
  assert.equal(isPermissionGateEnabled({ permission: {} }), true);
  assert.equal(isPermissionGateEnabled({ permission: { enabled: true } }), true);
  assert.equal(isPermissionGateEnabled({ permission: { enabled: false } }), false);
  assert.throws(() => isPermissionGateEnabled({ permission: { enabled: 'false' } }), /harus berupa boolean/);
});
