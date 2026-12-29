import { getZonedParts, zonedDateTimeToEpoch } from './instagram-scheduler.js';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SLOT_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const TERMINAL_STATUSES = new Set(['prepared', 'empty', 'failed', 'skipped_existing', 'skipped_missed']);

function addDays(dateKey, amount) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + amount));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

export function createPreparationState() {
  return { schemaVersion: 1, cycles: [], updatedAt: null };
}

export function validatePreparationState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)
    || state.schemaVersion !== 1 || !Array.isArray(state.cycles) || state.cycles.length > 5000) {
    throw new Error('Preparation state has an unsupported schema.');
  }
  const seen = new Set();
  for (const cycle of state.cycles) {
    if (!cycle || typeof cycle !== 'object'
      || typeof cycle.slotKey !== 'string'
      || !/^\d{4}-\d{2}-\d{2}@([01]\d|2[0-3]):[0-5]\d$/.test(cycle.slotKey)
      || !DATE_PATTERN.test(cycle.date || '')
      || typeof cycle.time !== 'string' || !SLOT_PATTERN.test(cycle.time)
      || cycle.slotKey !== `${cycle.date}@${cycle.time}`
      || !Number.isSafeInteger(cycle.slotAt) || !Number.isSafeInteger(cycle.prepareAt)
      || !['running', ...TERMINAL_STATUSES].includes(cycle.status)
      || (cycle.startedAt !== undefined && (typeof cycle.startedAt !== 'string' || !Number.isFinite(Date.parse(cycle.startedAt))))
      || (cycle.completedAt !== undefined && (typeof cycle.completedAt !== 'string' || !Number.isFinite(Date.parse(cycle.completedAt))))
      || (cycle.jobId !== undefined && (typeof cycle.jobId !== 'string' || cycle.jobId.length > 80))) {
      throw new Error('Preparation state contains an invalid cycle record.');
    }
    if (seen.has(cycle.slotKey)) throw new Error('Preparation state contains duplicate slot records.');
    seen.add(cycle.slotKey);
  }
  if (state.updatedAt !== undefined && state.updatedAt !== null
    && (typeof state.updatedAt !== 'string' || !Number.isFinite(Date.parse(state.updatedAt)))) {
    throw new Error('Preparation state updatedAt timestamp is invalid.');
  }
  return state;
}

export function getDuePreparationSlot(now = Date.now(), {
  timeZone = 'Asia/Jakarta',
  slots = ['09:00', '12:00', '18:00'],
  leadMinutes = 180,
  state = createPreparationState(),
  jobs = []
} = {}) {
  if (!Number.isFinite(now) || now < 0) throw new TypeError('now must be a non-negative finite timestamp.');
  if (typeof timeZone !== 'string' || !timeZone.trim()) throw new TypeError('timeZone must be a non-empty IANA timezone.');
  if (!Array.isArray(slots) || slots.length !== 3 || slots.some(slot => typeof slot !== 'string' || !SLOT_PATTERN.test(slot)) || new Set(slots).size !== 3) {
    throw new RangeError('slots must contain exactly three unique HH:MM values.');
  }
  if (!Number.isInteger(leadMinutes) || leadMinutes < 30 || leadMinutes > 720) {
    throw new RangeError('leadMinutes must be an integer from 30 through 720.');
  }
  if (!Array.isArray(jobs)) throw new TypeError('jobs must be an array.');
  validatePreparationState(state);
  const today = getZonedParts(now, timeZone).date;
  const completed = new Map(state.cycles.map(cycle => [cycle.slotKey, cycle]));
  const due = [];
  for (let dayOffset = 0; dayOffset <= 1; dayOffset += 1) {
    const date = addDays(today, dayOffset);
    for (const time of slots) {
      const slotAt = zonedDateTimeToEpoch(date, time, timeZone);
      const prepareAt = slotAt - leadMinutes * 60_000;
      if (now < prepareAt || now >= slotAt) continue;
      const slotKey = `${date}@${time}`;
      const previous = completed.get(slotKey);
      if (previous && TERMINAL_STATUSES.has(previous.status)) continue;
      const existingJob = jobs.find(job => job
        && job.status !== 'cancelled'
        && job.backlogDrained !== true
        && (job.slotKey === slotKey || job.slotHistory?.includes(slotKey)));
      due.push({
        date,
        time,
        slotKey,
        slotAt,
        prepareAt,
        timeZone,
        leadMinutes,
        existingJob: existingJob || null,
        previousStatus: previous?.status || null
      });
    }
  }
  return due.sort((a, b) => a.slotAt - b.slotAt)[0] || null;
}

export function upsertPreparationCycle(state, slot, {
  status,
  now = Date.now(),
  jobId,
  reason
} = {}) {
  validatePreparationState(state);
  if (!slot || typeof slot.slotKey !== 'string' || !['running', ...TERMINAL_STATUSES].includes(status)) {
    throw new TypeError('A valid slot and preparation status are required.');
  }
  if (!Number.isFinite(now) || now < 0) throw new TypeError('now must be a non-negative finite timestamp.');
  const record = {
    slotKey: slot.slotKey,
    date: slot.date,
    time: slot.time,
    slotAt: slot.slotAt,
    prepareAt: slot.prepareAt,
    status,
    ...(status === 'running' ? { startedAt: new Date(now).toISOString() } : { completedAt: new Date(now).toISOString() }),
    ...(jobId ? { jobId: String(jobId).slice(0, 80) } : {}),
    ...(reason ? { reason: String(reason).slice(0, 240) } : {})
  };
  const index = state.cycles.findIndex(cycle => cycle.slotKey === slot.slotKey);
  if (index >= 0) state.cycles[index] = record;
  else state.cycles.push(record);
  state.cycles.sort((a, b) => a.slotAt - b.slotAt);
  if (state.cycles.length > 1000) state.cycles.splice(0, state.cycles.length - 1000);
  state.updatedAt = new Date(now).toISOString();
  return record;
}
