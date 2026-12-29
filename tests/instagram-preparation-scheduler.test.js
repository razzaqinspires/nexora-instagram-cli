import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPreparationState,
  getDuePreparationSlot,
  upsertPreparationCycle,
  validatePreparationState
} from '../src/instagram-preparation-scheduler.js';
import { zonedDateTimeToEpoch } from '../src/instagram-scheduler.js';

const options = { timeZone: 'Asia/Jakarta', slots: ['09:00', '12:00', '18:00'], leadMinutes: 180 };

test('three daily preparation windows are exactly three hours before the configured slots', () => {
  const state = createPreparationState();
  const morning = zonedDateTimeToEpoch('2026-12-29', '06:00');
  const noon = zonedDateTimeToEpoch('2026-12-29', '09:00');
  const evening = zonedDateTimeToEpoch('2026-12-29', '15:00');
  assert.equal(getDuePreparationSlot(morning, { ...options, state })?.slotKey, '2026-12-29@09:00');
  assert.equal(getDuePreparationSlot(noon, { ...options, state })?.slotKey, '2026-12-29@12:00');
  const morningDone = upsertPreparationCycle(state, {
    slotKey: '2026-12-29@09:00', date: '2026-12-29', time: '09:00',
    slotAt: zonedDateTimeToEpoch('2026-12-29', '09:00'), prepareAt: morning
  }, { status: 'prepared', now: morning });
  assert.equal(morningDone.status, 'prepared');
  assert.equal(getDuePreparationSlot(noon, { ...options, state })?.slotKey, '2026-12-29@12:00');
  assert.equal(getDuePreparationSlot(evening, { ...options, state })?.slotKey, '2026-12-29@18:00');
});

test('missed preparation time is caught up only while its publication slot is still in the future', () => {
  const state = createPreparationState();
  const lateStart = zonedDateTimeToEpoch('2026-12-29', '07:30');
  assert.equal(getDuePreparationSlot(lateStart, { ...options, state })?.slotKey, '2026-12-29@09:00');
  const afterSlot = zonedDateTimeToEpoch('2026-12-29', '09:01');
  assert.notEqual(getDuePreparationSlot(afterSlot, { ...options, state })?.slotKey, '2026-12-29@09:00');
});

test('existing queue jobs reserve the slot and are not prepared twice', () => {
  const state = createPreparationState();
  const now = zonedDateTimeToEpoch('2026-12-29', '06:00');
  const slot = getDuePreparationSlot(now, {
    ...options, state,
    jobs: [{ id: 'existing01', slotKey: '2026-12-29@09:00', status: 'queued' }]
  });
  assert.equal(slot.existingJob.id, 'existing01');
});

test('a running preparation cycle resumes after restart but completed slots are not repeated', () => {
  const state = createPreparationState();
  const now = zonedDateTimeToEpoch('2026-12-29', '06:00');
  const slot = getDuePreparationSlot(now, { ...options, state });
  upsertPreparationCycle(state, slot, { status: 'running', now });
  assert.equal(getDuePreparationSlot(now + 1000, { ...options, state })?.slotKey, slot.slotKey);
  upsertPreparationCycle(state, slot, { status: 'empty', now: now + 1000 });
  assert.equal(getDuePreparationSlot(now + 2000, { ...options, state }), null);
});

test('preparation state rejects malformed and duplicate entries', () => {
  const state = createPreparationState();
  assert.throws(() => validatePreparationState({ schemaVersion: 1, cycles: [{ slotKey: 'bad' }] }), /invalid cycle/i);
  const now = zonedDateTimeToEpoch('2026-12-29', '06:00');
  const slot = getDuePreparationSlot(now, { ...options, state });
  upsertPreparationCycle(state, slot, { status: 'running', now });
  assert.throws(() => validatePreparationState({ ...state, cycles: [...state.cycles, state.cycles[0]] }), /duplicate/i);
});
