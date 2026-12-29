import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_DAILY_PUBLISH_LIMIT,
  getDailyPublishingQuota,
  reserveDailyPublishingAttempt
} from '../src/instagram-publishing-quota.js';

function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-publish-quota-'));
}

function cleanup(root) {
  fs.rmSync(root, { recursive: true, force: true });
}

test('daily publishing quota defaults to five and persists reservations', () => {
  const root = makeRoot();
  try {
    assert.equal(DEFAULT_DAILY_PUBLISH_LIMIT, 5);
    const now = Date.parse('2026-12-29T04:00:00.000Z');
    const first = reserveDailyPublishingAttempt({ root, now });
    assert.deepEqual(
      { dateKey: first.dateKey, used: first.used, remaining: first.remaining },
      { dateKey: '2026-12-29', used: 1, remaining: 4 }
    );
    const status = getDailyPublishingQuota({ root, now });
    assert.equal(status.used, 1);
    assert.equal(status.remaining, 4);
  } finally {
    cleanup(root);
  }
});

test('daily publishing quota rejects the sixth attempt and preserves the ledger', () => {
  const root = makeRoot();
  try {
    const now = Date.parse('2026-12-29T04:00:00.000Z');
    for (let index = 0; index < 5; index += 1) {
      reserveDailyPublishingAttempt({ root, now, source: 'backlog' });
    }
    assert.throws(
      () => reserveDailyPublishingAttempt({ root, now }),
      error => error.code === 'DAILY_PUBLISH_LIMIT_REACHED' && error.used === 5
    );
    assert.equal(getDailyPublishingQuota({ root, now }).used, 5);
    const ledger = JSON.parse(fs.readFileSync(path.join(root, 'data', 'daily-publishing-ledger.json'), 'utf8'));
    assert.equal(ledger.entries.length, 5);
  } finally {
    cleanup(root);
  }
});

test('daily publishing quota resets at midnight in the configured timezone', () => {
  const root = makeRoot();
  try {
    const beforeMidnight = Date.parse('2026-12-29T16:59:00.000Z');
    const afterMidnight = Date.parse('2026-12-29T17:01:00.000Z');
    reserveDailyPublishingAttempt({ root, now: beforeMidnight, timeZone: 'Asia/Jakarta' });
    const status = getDailyPublishingQuota({ root, now: afterMidnight, timeZone: 'Asia/Jakarta' });
    assert.equal(status.dateKey, '2026-12-30');
    assert.equal(status.used, 0);
    assert.equal(status.remaining, 5);
  } finally {
    cleanup(root);
  }
});

test('daily publishing quota fails closed when the ledger is corrupted', () => {
  const root = makeRoot();
  try {
    const directory = path.join(root, 'data');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'daily-publishing-ledger.json'), '{broken');
    assert.throws(
      () => reserveDailyPublishingAttempt({ root, now: Date.parse('2026-12-29T04:00:00.000Z') }),
      /publication is held/
    );
  } finally {
    cleanup(root);
  }
});

test('daily publishing quota validates limits and timezones', () => {
  const root = makeRoot();
  try {
    assert.throws(() => getDailyPublishingQuota({ root, limit: 0 }), /dailyPublishLimit/);
    assert.throws(() => getDailyPublishingQuota({ root, timeZone: 'Not/AZone' }), /Invalid publishing timezone/);
  } finally {
    cleanup(root);
  }
});
