/**
 * Direct Instagram login flow shared with the previously working selfbot.
 *
 * This deliberately does not call simulate.preLoginFlow() or
 * simulate.postLoginFlow(). Those additional calls were absent from the
 * reference selfbot flow and may hit endpoints that return 404.
 */
export async function performDirectInstagramLogin(ig, username, password) {
  if (!ig?.account || typeof ig.account.login !== 'function') {
    throw new TypeError('Instagram client does not expose account.login().');
  }
  return ig.account.login(username, password);
}

/**
 * Explain the known app-version rejection without implying that credentials
 * are wrong or suggesting retries/identity spoofing.
 */
export function formatInstagramLoginFailure(error) {
  const message = String(error?.message || error || 'Unknown Instagram login error');
  if (/Your version of Instagram is out of date|version of Instagram is out of date/i.test(message)) {
    return [
      'Instagram menolak versi/identitas aplikasi klien yang dikirim oleh instagram-private-api.',
      'Nexora sudah menggunakan direct account.login() seperti selfbot.zip; ini bukan bukti bahwa password salah.',
      'Jangan mengulang login berkali-kali atau mengubah fingerprint/versi aplikasi secara acak.',
      `Detail server: ${message}`
    ].join(' ');
  }
  return `Login Instagram gagal: ${message}`;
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
