/**
 * Guarded authentication helpers for the legacy instagram-private-api client.
 * Never pass credentials to the login endpoint until the launcher response
 * has supplied the password-encryption key expected by the SDK.
 */

function hasPasswordEncryptionKey(ig) {
  const keyId = ig?.state?.passwordEncryptionKeyId;
  const publicKey = ig?.state?.passwordEncryptionPubKey;
  return keyId !== undefined && keyId !== null && String(keyId).length > 0
    && typeof publicKey === 'string' && publicKey.trim().length > 0;
}

/**
 * Extract only allow-listed diagnostic fields. Walk a short cause chain because
 * HTTP clients often wrap the useful transport error in a generic Error.
 * Never return arbitrary messages, URLs, headers, or response payloads.
 */
export function summarizeInstagramError(error) {
  const chain = [];
  const seen = new Set();
  let current = error;
  for (let depth = 0; current && depth < 4 && !seen.has(current); depth += 1) {
    if (typeof current !== 'object' && typeof current !== 'function') break;
    seen.add(current);
    chain.push(current);
    current = current.cause;
  }

  let statusCode = null;
  let route = null;
  let errorType = null;
  let errorClass = null;
  let errorCode = null;

  for (const item of chain) {
    const message = typeof item.message === 'string' ? item.message : '';
    const statusValue = item.response?.statusCode ?? item.response?.status ?? item.statusCode ?? item.status;
    const fromMessage = message.match(/(?:-|HTTP\s+|status(?:Code)?\s*[=:]?\s*)([1-5]\d{2})\b/i)?.[1];
    if (statusCode === null) {
      const candidate = statusValue ?? fromMessage;
      if (candidate !== undefined && candidate !== null && Number.isInteger(Number(candidate))) {
        const parsed = Number(candidate);
        if (parsed >= 100 && parsed <= 599) statusCode = parsed;
      }
    }

    if (!route) {
      const messageRoute = message.match(/\b(?:GET|POST|PUT|DELETE|PATCH)\s+(\/api\/v1\/[A-Za-z0-9_./-]+)/i)?.[1];
      const requestRoute = item.response?.request?.path ?? item.response?.request?.url ?? item.request?.path ?? item.request?.url ?? item.path;
      const safeRoute = typeof requestRoute === 'string'
        ? requestRoute.match(/\/api\/v1\/[A-Za-z0-9_./-]+/)?.[0]
        : null;
      route = messageRoute || safeRoute || route;
    }

    const rawType = item.response?.body?.error_type ?? item.error_type;
    if (!errorType && typeof rawType === 'string' && /^[a-z0-9_]{1,64}$/i.test(rawType)) errorType = rawType;

    const rawClass = item.name || item.constructor?.name;
    if (!errorClass && typeof rawClass === 'string' && /^[A-Za-z][A-Za-z0-9_$]{0,63}$/.test(rawClass)) {
      errorClass = rawClass;
    }

    const rawCode = item.code ?? item.errno;
    if (!errorCode && (typeof rawCode === 'string' || Number.isInteger(rawCode))) {
      const candidate = String(rawCode);
      if (/^[A-Z][A-Z0-9_]{1,47}$/.test(candidate)) errorCode = candidate;
    }
  }

  return {
    statusCode,
    route,
    errorType,
    errorClass: errorClass || 'UnknownError',
    errorCode
  };
}

/**
 * Test the public launcher/password-key bootstrap without submitting a
 * username or password and without writing a session.
 */
export async function probeInstagramLoginBootstrap(ig) {
  if (!ig?.state || typeof ig.state !== 'object') {
    return {
      attempted: false,
      keyAvailable: false,
      summary: { statusCode: null, route: null, errorType: null, errorClass: 'InvalidClientState' }
    };
  }

  if (hasPasswordEncryptionKey(ig)) {
    return { attempted: false, keyAvailable: true, summary: null };
  }

  if (typeof ig.launcher?.preLoginSync !== 'function') {
    return {
      attempted: false,
      keyAvailable: false,
      summary: { statusCode: null, route: '/api/v1/launcher/sync/', errorType: null, errorClass: 'LauncherUnavailable' }
    };
  }

  let error = null;
  try {
    await ig.launcher.preLoginSync();
  } catch (caught) {
    error = caught;
  }

  const keyAvailable = hasPasswordEncryptionKey(ig);
  return {
    attempted: true,
    keyAvailable,
    summary: error ? summarizeInstagramError(error) : null
  };
}

/**
 * Direct legacy login flow. The old SDK's account.login() internally calls
 * qe/sync when it has no encryption key; fetch the key from launcher/sync
 * first and fail closed if that did not work.
 */
export async function performDirectInstagramLogin(ig, username, password) {
  if (!ig?.account || typeof ig.account.login !== 'function') {
    throw new TypeError('Instagram client does not expose account.login().');
  }
  if (!ig?.state || typeof ig.state !== 'object') {
    throw new TypeError('Instagram client does not expose a usable state object.');
  }

  const bootstrap = await probeInstagramLoginBootstrap(ig);
  if (!bootstrap.keyAvailable) {
    const summary = bootstrap.summary || {};
    const detail = [
      summary.statusCode ? `HTTP ${summary.statusCode}` : null,
      summary.route || '/api/v1/launcher/sync/',
      summary.errorType || summary.errorClass
    ].filter(Boolean).join(' · ');
    throw new Error(
      'Instagram tidak memberikan password-encryption key melalui launcher/sync. '
      + 'Login dihentikan sebelum account.login() agar password tidak dikirim dan SDK tidak jatuh ke endpoint qe/sync yang sudah usang.'
      + (detail ? ` Detail aman: ${detail}.` : '')
    );
  }

  return ig.account.login(username, password);
}

/**
 * Translate login errors without printing response bodies, credentials,
 * cookies, authorization headers, or challenge payloads.
 */
export function formatInstagramLoginFailure(error, sdkInfo = {}) {
  const summary = summarizeInstagramError(error);
  const detail = [
    summary.statusCode ? `HTTP ${summary.statusCode}` : null,
    summary.route,
    summary.errorType,
    summary.errorCode,
    summary.errorClass
  ].filter(Boolean).join(' · ') || 'Instagram request failed';

  const message = [error, error?.cause, error?.response?.body].map(item => typeof item?.message === 'string' ? item.message : typeof item === 'string' ? item : '').join(' ');
  if (summary.errorType === 'needs_upgrade' || /Your version of Instagram is out of date|version of Instagram is out of date/i.test(message)) {
    const app = sdkInfo.appVersion ? ` SDK melaporkan appVersion ${sdkInfo.appVersion}${sdkInfo.appVersionCode ? ` (build ${sdkInfo.appVersionCode})` : ''}.` : '';
    return [
      'Instagram menolak versi/identitas aplikasi klien dan protokol autentikasi yang dikirim SDK.',
      'Ini bukan bukti bahwa password salah.',
      'instagram-private-api 1.46.1 memakai endpoint login legacy; launcher bootstrap hanya menyiapkan password key dan tidak memperbarui protokol login.',
      'Jangan mengulang login berkali-kali. Dibutuhkan migrasi teruji ke engine login CAA yang lebih baru.',
      app,
      `Detail aman: ${detail}.`
    ].join(' ');
  }

  if (summary.statusCode === 429) {
    return 'Instagram membatasi permintaan (HTTP 429). Hentikan percobaan login dan jangan retry otomatis. Detail aman: ' + detail;
  }
  if (/challenge_required|checkpoint_required/i.test(message) || summary.errorType === 'challenge_required') {
    return 'Instagram meminta verifikasi keamanan tambahan. Selesaikan pemeriksaan melalui aplikasi/situs Instagram resmi; CLI tidak mencoba melewati challenge. Detail aman: ' + detail;
  }
  if (summary.route?.includes('/api/v1/accounts/login/') && summary.statusCode === 400) {
    return 'Endpoint login legacy menolak request. Periksa versi/protokol SDK; ini belum membuktikan password salah. Detail aman: ' + detail;
  }
  return `Login Instagram gagal. Detail aman: ${detail}.`;
}

export function assertLoggedInIdentity(user, requestedUsername) {
  if (!user || typeof user.username !== 'string' || !user.username) {
    throw new Error('Instagram mengembalikan respons login tanpa username. Session tidak disimpan.');
  }
  if (user.username.toLowerCase() !== String(requestedUsername).toLowerCase()) {
    throw new Error(
      `Identitas hasil login tidak cocok dengan username yang diminta (@${requestedUsername}). Session tidak disimpan.`
    );
  }
  return user;
}
