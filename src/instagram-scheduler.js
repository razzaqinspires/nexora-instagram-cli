const DATE_PARTS = ['year', 'month', 'day', 'hour', 'minute', 'second'];
const SLOT_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const JOB_STATUSES = new Set([
  'queued',
  'pending_approval',
  'uploading',
  'published',
  'needs_review',
  'cancelled'
]);

/** Keep discovery source labels separate from validated hashtag metadata. */
export function getQueueAttribution(candidate = {}) {
  const source = candidate.source || 'unknown';
  const hashtag = source === 'saved_reels' && candidate.hashtag === 'Saved Reels'
    ? undefined
    : candidate.hashtag;
  return {
    source,
    ...(hashtag !== undefined ? { hashtag } : {})
  };
}

export function getQueueAttributionLabel(candidate = {}) {
  const attribution = getQueueAttribution(candidate);
  return attribution.hashtag || (attribution.source === 'saved_reels' ? 'Saved Reels' : String(attribution.source));
}

export function getZonedParts(value = Date.now(), timeZone = 'Asia/Jakarta') {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.filter(part => DATE_PARTS.includes(part.type)).map(part => [part.type, Number(part.value)]));
  return {
    ...values,
    date: `${values.year}-${String(values.month).padStart(2, '0')}-${String(values.day).padStart(2, '0')}`,
    time: `${String(values.hour).padStart(2, '0')}:${String(values.minute).padStart(2, '0')}`
  };
}

function addDays(dateKey, amount) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + amount));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function isValidDateKey(dateKey) {
  if (typeof dateKey !== 'string' || !DATE_PATTERN.test(dateKey)) return false;
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day;
}

function validateSlots(slots) {
  if (!Array.isArray(slots) || slots.length !== 3) throw new Error('Jadwal harus memiliki tepat tiga slot waktu per hari.');
  if (slots.some(slot => typeof slot !== 'string' || !SLOT_PATTERN.test(slot))) throw new Error('Format slot waktu tidak valid. Gunakan HH:mm.');
  if (new Set(slots).size !== slots.length) throw new Error('Slot jadwal tidak boleh duplikat.');
  return [...slots].sort();
}

export function zonedDateTimeToEpoch(dateKey, time, timeZone = 'Asia/Jakarta') {
  if (!isValidDateKey(dateKey)) throw new Error(`Tanggal jadwal tidak valid: ${dateKey}`);
  if (typeof time !== 'string' || !SLOT_PATTERN.test(time)) throw new Error(`Waktu jadwal tidak valid: ${time}`);
  try { new Intl.DateTimeFormat('en', { timeZone }); }
  catch { throw new Error(`Zona waktu tidak valid: ${timeZone}`); }
  const [year, month, day] = dateKey.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = targetUtc;
  for (let index = 0; index < 5; index += 1) {
    const local = getZonedParts(guess, timeZone);
    const representedUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
    const difference = targetUtc - representedUtc;
    if (difference === 0) return guess;
    guess += difference;
  }
  const finalParts = getZonedParts(guess, timeZone);
  if (finalParts.date !== dateKey || finalParts.time !== time) {
    throw new Error(`Waktu ${dateKey} ${time} tidak dapat direpresentasikan pada zona ${timeZone}.`);
  }
  return guess;
}

function getOccupiedSlots(jobs) {
  const occupied = new Set();
  for (const job of jobs.filter(item => item?.status !== 'cancelled' && item?.backlogDrained !== true)) {
    if (job.slotKey) occupied.add(job.slotKey);
    for (const key of Array.isArray(job.slotHistory) ? job.slotHistory : []) occupied.add(key);
  }
  return occupied;
}

/**
 * Assigns the next slot without backfilling elapsed windows.
 * A slot is usable in [slotAt, slotAt + windowMinutes). At 19:00,
 * 09:00 and 12:00 are expired while 18:00 can still be used until 20:00.
 */
export function scheduleNextSlot(now = Date.now(), jobs = [], {
  timeZone = 'Asia/Jakarta',
  slots = ['09:00', '12:00', '18:00'],
  windowMinutes = 120,
  searchDays = 3650
} = {}) {
  const normalizedSlots = validateSlots(slots);
  if (!Number.isFinite(now)) throw new Error('Waktu referensi scheduler tidak valid.');
  if (!Number.isInteger(windowMinutes) || windowMinutes < 1 || windowMinutes > 240) throw new Error('windowMinutes harus berupa bilangan bulat 1 sampai 240.');
  const slotMinutes = normalizedSlots.map(value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3)));
  const minGap = Math.min(slotMinutes[1] - slotMinutes[0], slotMinutes[2] - slotMinutes[1], 1440 - slotMinutes[2] + slotMinutes[0]);
  if (windowMinutes > minGap) throw new Error(`windowMinutes (${windowMinutes}) tidak boleh melebihi jarak slot terdekat (${minGap} menit).`);
  if (!Number.isInteger(searchDays) || searchDays < 1 || searchDays > 36500) throw new Error('searchDays harus berupa bilangan bulat 1 sampai 36500.');
  const current = getZonedParts(now, timeZone);
  const occupied = getOccupiedSlots(jobs);

  for (let dayOffset = 0; dayOffset <= searchDays; dayOffset += 1) {
    const date = addDays(current.date, dayOffset);
    for (const time of normalizedSlots) {
      const slotKey = `${date}@${time}`;
      if (occupied.has(slotKey)) continue;
      const slotAt = zonedDateTimeToEpoch(date, time, timeZone);
      const slotEnd = slotAt + windowMinutes * 60_000;
      if (dayOffset === 0 && now >= slotEnd) continue; // elapsed window is never reused
      if (slotAt > now) {
        return { date, time, slotKey, slotAt, scheduledAt: slotAt, timeZone, lateStart: false };
      }
      if (dayOffset === 0 && now >= slotAt && now < slotEnd) {
        return { date, time, slotKey, slotAt, scheduledAt: now, timeZone, lateStart: now > slotAt };
      }
    }
  }
  throw new Error(`Tidak menemukan slot kosong dalam ${searchDays} hari ke depan.`);
}

export function inspectDailySlots(now = Date.now(), jobs = [], {
  timeZone = 'Asia/Jakarta',
  slots = ['09:00', '12:00', '18:00'],
  windowMinutes = 120
} = {}) {
  const current = getZonedParts(now, timeZone);
  const occupied = getOccupiedSlots(jobs);
  return validateSlots(slots).map(time => {
    const slotAt = zonedDateTimeToEpoch(current.date, time, timeZone);
    const slotEnd = slotAt + windowMinutes * 60_000;
    const slotKey = `${current.date}@${time}`;
    let status = 'upcoming';
    if (now >= slotEnd) status = 'expired';
    else if (occupied.has(slotKey)) status = 'reserved';
    else if (now >= slotAt) status = 'active';
    return { date: current.date, time, slotKey, slotAt, slotEnd, status, timeZone };
  });
}

export function getDueJobs(jobs = [], now = Date.now()) {
  return jobs.filter(job => {
    if (job.status !== 'queued') return false;
    const requestedAt = Date.parse(job.manualPublishRequestedAt || '');
    const manuallyRequested = typeof job.manualPublishRequestId === 'string'
      && Number.isFinite(requestedAt) && requestedAt <= now;
    return Number(job.scheduledAt) <= now || manuallyRequested;
  }).sort((a, b) => {
    const aManual = Number.isFinite(Date.parse(a.manualPublishRequestedAt || ''));
    const bManual = Number.isFinite(Date.parse(b.manualPublishRequestedAt || ''));
    if (aManual !== bManual) return aManual ? -1 : 1;
    return Number(a.scheduledAt) - Number(b.scheduledAt);
  });
}

export function getUpcomingJobs(jobs = []) {
  return jobs.filter(job => ['queued', 'pending_approval', 'uploading', 'needs_review'].includes(job.status))
    .sort((a, b) => Number(a.scheduledAt) - Number(b.scheduledAt));
}

export function rescheduleMissedJobs(jobs = [], now = Date.now(), options = {}) {
  const updated = jobs.map(job => ({ ...job }));
  const window = (options.windowMinutes ?? 120) * 60_000;
  for (const job of updated) {
    if (job.status !== 'queued' || job.backlogRecoveryStatus === 'pending') continue;
    const manualRequestAt = Date.parse(job.manualPublishRequestedAt || '');
    if (typeof job.manualPublishRequestId === 'string' && Number.isFinite(manualRequestAt) && manualRequestAt <= now) {
      continue; // An explicit manual request takes precedence over routine missed-slot reconciliation.
    }
    const slotAt = Number.isFinite(Number(job.slotAt))
      ? Number(job.slotAt)
      : (job.date && job.time ? zonedDateTimeToEpoch(job.date, job.time, job.timeZone || options.timeZone || 'Asia/Jakarta') : Number(job.scheduledAt));
    // Expiry is based on the original slot start, not scheduledAt. Late-start
    // assignments must still expire at the fixed end of their slot window.
    if (!Number.isFinite(slotAt) || now < slotAt + window) continue;
    if (job.manualSchedule === true) {
      job.status = 'needs_review';
      job.lastError = 'Jadwal manual terlewat saat terminal tidak aktif; tidak dipindahkan ke slot rutin agar waktu publikasi tidak berubah diam-diam.';
      job.missedAt = new Date(now).toISOString();
      continue;
    }
    const occupiedWithoutThisJob = updated.filter(other => other.id !== job.id);
    occupiedWithoutThisJob.push({ status: 'queued', slotHistory: [...(job.slotHistory || []), job.slotKey].filter(Boolean) });
    const next = scheduleNextSlot(now, occupiedWithoutThisJob, options);
    const oldSlot = job.slotKey;
    Object.assign(job, next, {
      slotHistory: [...new Set([...(job.slotHistory || []), oldSlot].filter(Boolean))],
      rescheduledAt: new Date(now).toISOString(),
      lastError: 'Jendela slot asli sudah berakhir saat terminal tidak aktif; dipindahkan ke slot kosong berikutnya.'
    });
  }
  return updated;
}

function isSafeRelativeProjectPath(value) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\\') || value.includes('\0')) return false;
  if (value.startsWith('/') || /^[a-zA-Z]:/.test(value)) return false;
  const segments = value.split('/');
  return segments.every(segment => segment && segment !== '.' && segment !== '..');
}

function isReelUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    return url.protocol === 'https:' && host === 'instagram.com' && !url.username && !url.password
      && !url.port && !url.search && !url.hash
      && /^\/reel\/[A-Za-z0-9_-]+\/?$/i.test(url.pathname);
  } catch { return false; }
}

function validateSlotHistory(history, configuredSlots) {
  if (!Array.isArray(history) || new Set(history).size !== history.length) return false;
  return history.every(key => {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}@([01]\d|2[0-3]):[0-5]\d$/.test(key)) return false;
    return isValidDateKey(key.slice(0, 10)) && configuredSlots.includes(key.slice(11));
  });
}

/** Fail-closed validation for persistent publishing queue data. */
export function validatePublishingQueue(data, { windowMinutes = 120, slots = ['09:00', '12:00', '18:00'] } = {}) {
  const configuredSlots = validateSlots(slots);
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.jobs)) {
    throw new Error('Struktur antrean tidak valid: properti jobs harus berupa array. Autopilot dihentikan demi keamanan.');
  }
  if (data.jobs.length > 5000) throw new Error('Antrean melebihi batas aman 5000 pekerjaan. Autopilot dihentikan.');
  if (data.schemaVersion !== undefined && (!Number.isInteger(data.schemaVersion) || data.schemaVersion < 1 || data.schemaVersion > 2)) throw new Error(`Versi skema antrean tidak didukung: ${data.schemaVersion}. Perbarui atau migrasikan antrean sebelum melanjutkan.`);
  if (data.updatedAt !== undefined && data.updatedAt !== null && (typeof data.updatedAt !== 'string' || !Number.isFinite(Date.parse(data.updatedAt)))) throw new Error('Timestamp updatedAt pada antrean tidak valid.');
  if (!Number.isInteger(windowMinutes) || windowMinutes < 1 || windowMinutes > 240) throw new Error('windowMinutes pada validasi antrean tidak valid.');
  const minutes = configuredSlots.map(value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3)));
  const minGap = Math.min(minutes[1] - minutes[0], minutes[2] - minutes[1], 1440 - minutes[2] + minutes[0]);
  if (windowMinutes > minGap) throw new Error('Jendela slot antrean tumpang tindih dengan slot berikutnya.');
  const ids = new Set();
  const urls = new Set();
  const slotOwners = new Set();
  const historicalSlotOwners = new Map();
  const dayCounts = new Map();
  const fileOwners = new Map();
  for (const [index, job] of data.jobs.entries()) {
    const label = `Antrean pekerjaan #${index + 1}`;
    if (!job || typeof job !== 'object' || Array.isArray(job)) throw new Error(`${label} bukan object yang valid.`);
    if (typeof job.id !== 'string' || !/^[A-Za-z0-9-]{8,80}$/.test(job.id) || ids.has(job.id)) throw new Error(`${label} memiliki ID kosong, tidak valid, atau duplikat.`);
    ids.add(job.id);
    if (!JOB_STATUSES.has(job.status)) throw new Error(`${label} memiliki status yang tidak dikenal: ${job.status}.`);
    if (!isReelUrl(job.url)) throw new Error(`${label} bukan URL Instagram Reel HTTPS yang valid.`);
    if (job.status !== 'cancelled') {
      if (urls.has(job.url)) throw new Error(`${label} menduplikasi URL video dalam antrean aktif.`);
      urls.add(job.url);
    }
    if (job.manualSchedule !== undefined && typeof job.manualSchedule !== 'boolean') throw new Error(`${label} memiliki penanda manualSchedule yang tidak valid.`);
    if (job.preserveFiles !== undefined && typeof job.preserveFiles !== 'boolean') throw new Error(`${label} memiliki penanda preserveFiles yang tidak valid.`);
    if (job.backlogDrained !== undefined && typeof job.backlogDrained !== 'boolean') throw new Error(`${label} memiliki penanda backlogDrained yang tidak valid.`);
    if (job.backlogDrained === true && job.status !== 'published') throw new Error(`${label} hanya boleh menandai backlogDrained setelah upload berstatus published.`);
    if (job.backlogDrainedAt !== undefined && (typeof job.backlogDrainedAt !== 'string' || !Number.isFinite(Date.parse(job.backlogDrainedAt)))) throw new Error(`${label} memiliki timestamp backlogDrainedAt yang tidak valid.`);
    if (job.backlogOriginalSlotKey !== undefined || job.backlogOriginalSlotAt !== undefined) {
      if (typeof job.backlogOriginalSlotKey !== 'string'
        || !/^\\d{4}-\\d{2}-\\d{2}@([01]\\d|2[0-3]):[0-5]\\d$/.test(job.backlogOriginalSlotKey)
        || !isValidDateKey(job.backlogOriginalSlotKey.slice(0, 10))
        || !Number.isSafeInteger(job.backlogOriginalSlotAt)) {
        throw new Error(`${label} memiliki metadata slot backlog asal yang tidak valid.`);
      }
      const originalExpected = zonedDateTimeToEpoch(job.backlogOriginalSlotKey.slice(0, 10), job.backlogOriginalSlotKey.slice(11), job.timeZone);
      if (Math.abs(originalExpected - job.backlogOriginalSlotAt) > 1000) throw new Error(`${label} memiliki timestamp slot backlog yang tidak cocok dengan zona waktunya.`);
    }
    if (job.backlogRecoveryStatus !== undefined && !['pending', 'needs_review', 'published'].includes(job.backlogRecoveryStatus)) {
      throw new Error(`${label} memiliki status backlogRecoveryStatus yang tidak dikenal.`);
    }
    if (job.backlogNextAttemptAt !== undefined && (typeof job.backlogNextAttemptAt !== 'string' || !Number.isFinite(Date.parse(job.backlogNextAttemptAt)))) {
      throw new Error(`${label} memiliki timestamp backlogNextAttemptAt yang tidak valid.`);
    }
    if (job.preparationCycleKey !== undefined && (typeof job.preparationCycleKey !== 'string' || job.preparationCycleKey !== job.slotKey)) {
      throw new Error(`${label} memiliki preparationCycleKey yang tidak cocok dengan slot target.`);
    }
    if (job.manualPublishRequestId !== undefined || job.manualPublishRequestedAt !== undefined) {
      if (typeof job.manualPublishRequestId !== 'string'
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(job.manualPublishRequestId)
        || typeof job.manualPublishRequestedAt !== 'string'
        || !Number.isFinite(Date.parse(job.manualPublishRequestedAt))) {
        throw new Error(`${label} memiliki metadata permintaan upload manual yang tidak valid.`);
      }
    }
    if (!isValidDateKey(job.date) || typeof job.time !== 'string' || !SLOT_PATTERN.test(job.time)) throw new Error(`${label} memiliki tanggal atau waktu slot yang tidak valid.`);
    if (job.slotKey !== `${job.date}@${job.time}`) throw new Error(`${label} memiliki slotKey yang tidak cocok dengan tanggal/waktunya.`);
    if (job.manualSchedule !== true && !configuredSlots.includes(job.time)) throw new Error(`${label} menggunakan slot ${job.time} yang tidak ada dalam konfigurasi saat ini.`);
    if (!Number.isSafeInteger(job.slotAt) || !Number.isSafeInteger(job.scheduledAt)) throw new Error(`${label} memiliki timestamp jadwal yang tidak valid atau bukan integer epoch yang aman.`);
    if (typeof job.timeZone !== 'string' || !job.timeZone.trim() || job.timeZone.length > 100) throw new Error(`${label} tidak memiliki zona waktu yang valid.`);
    try { new Intl.DateTimeFormat('en', { timeZone: job.timeZone }); }
    catch { throw new Error(`${label} menggunakan zona waktu yang tidak dikenal.`); }
    let expectedSlotAt;
    try { expectedSlotAt = zonedDateTimeToEpoch(job.date, job.time, job.timeZone); }
    catch { throw new Error(`${label} memiliki zona waktu atau waktu slot yang tidak valid.`); }
    if (Math.abs(expectedSlotAt - Number(job.slotAt)) > 1000) throw new Error(`${label} memiliki slotAt yang tidak sesuai dengan zona waktunya.`);
    if (Number(job.scheduledAt) < Number(job.slotAt) || Number(job.scheduledAt) >= Number(job.slotAt) + windowMinutes * 60_000) {
      throw new Error(`${label} memiliki scheduledAt di luar jendela slot yang sah.`);
    }
    if (!Number.isInteger(job.attempts) || job.attempts < 0 || job.attempts > 1000) throw new Error(`${label} memiliki nilai attempts yang tidak valid.`);
    if (typeof job.rawFile !== 'string' || !isSafeRelativeProjectPath(job.rawFile)
      || typeof job.editedFile !== 'string' || !isSafeRelativeProjectPath(job.editedFile)
      || !/\.(mp4|mov|m4v|mkv|webm)$/i.test(job.rawFile)
      || !/\.mp4$/i.test(job.editedFile)) {
      throw new Error(`${label} memiliki path file yang tidak aman; file mentah harus berupa video dan file hasil edit wajib MP4.`);
    }
    if (job.rawFile === job.editedFile) throw new Error(`${label} menggunakan file asli dan file edit yang sama; cleanup dapat menghapus sumber sebelum waktunya.`);
    if (!['cancelled', 'published'].includes(job.status)) {
      for (const mediaPath of new Set([job.rawFile, job.editedFile])) {
        const owner = fileOwners.get(mediaPath);
        if (owner && owner !== job.id) throw new Error(`${label} berbagi file sementara dengan pekerjaan lain (${mediaPath}).`);
        fileOwners.set(mediaPath, job.id);
      }
    }
    if (job.sourceCaption !== undefined && (typeof job.sourceCaption !== 'string' || job.sourceCaption.length > 2200)) throw new Error(`${label} memiliki caption dengan tipe data tidak valid atau melebihi 2200 karakter.`);
    if (job.title !== undefined && (typeof job.title !== 'string' || job.title.length > 500)) throw new Error(`${label} memiliki judul yang tidak valid.`);
    if (job.hashtag !== undefined && (typeof job.hashtag !== 'string' || !/^#[\p{L}\p{N}_]{2,50}$/u.test(job.hashtag))) throw new Error(`${label} memiliki hashtag yang tidak valid.`);
    if (job.manualSchedule === true && job.slotHistory !== undefined && (!Array.isArray(job.slotHistory) || job.slotHistory.length > 0)) throw new Error(`${label} adalah jadwal manual dan tidak boleh memiliki slotHistory rutin.`);
    if (job.manualSchedule !== true && job.slotHistory !== undefined && !validateSlotHistory(job.slotHistory, configuredSlots)) throw new Error(`${label} memiliki slotHistory yang tidak valid, duplikat, atau menggunakan waktu yang bukan slot resmi.`);
    if (job.slotHistory?.includes(job.slotKey)) throw new Error(`${label} memakai slot saat ini sekaligus sebagai slot riwayat.`);
    if (job.status !== 'cancelled' && job.backlogDrained !== true) {
      if (slotOwners.has(job.slotKey) || historicalSlotOwners.has(job.slotKey)) throw new Error(`${label} berbenturan dengan slot ${job.slotKey} yang sudah dipakai atau dicatat dalam riwayat.`);
      slotOwners.add(job.slotKey);
      for (const historyKey of job.slotHistory || []) {
        if (slotOwners.has(historyKey) || historicalSlotOwners.has(historyKey)) throw new Error(`${label} memiliki slot riwayat yang berbenturan: ${historyKey}.`);
        historicalSlotOwners.set(historyKey, job.id);
      }
      if (job.manualSchedule !== true) {
        const dayCount = (dayCounts.get(job.date) || 0) + 1;
        if (dayCount > configuredSlots.length) throw new Error(`Tanggal ${job.date} memiliki lebih dari ${configuredSlots.length} pekerjaan aktif.`);
        dayCounts.set(job.date, dayCount);
      }
    }
  }
  return { ...data, schemaVersion: Number.isInteger(data.schemaVersion) ? data.schemaVersion : 2 };
}
