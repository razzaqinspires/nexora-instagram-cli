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
  if (!ig?.state || typeof ig.state !== 'object') {
    throw new TypeError('Instagram client does not expose a usable state object.');
  }

  const hasPasswordEncryptionKey = () => {
    const keyId = ig.state.passwordEncryptionKeyId;
    const publicKey = ig.state.passwordEncryptionPubKey;
    return keyId !== undefined && keyId !== null && String(keyId).length > 0
      && typeof publicKey === 'string' && publicKey.trim().length > 0;
  };

  // account.login() in instagram-private-api@1.46.1 internally calls
  // qe.syncLoginExperiments() when the password-encryption key is absent.
  // Instagram now returns 404 from that legacy endpoint. Bootstrap only the
  // launcher endpoint first; Request.updateState() extracts the encryption
  // key ID/public key from response headers before handling the response body.
  if (!hasPasswordEncryptionKey()) {
    if (typeof ig.launcher?.preLoginSync !== 'function') {
      throw new Error(
        'SDK tidak menyediakan launcher.preLoginSync(); login dihentikan sebelum password dikirim.'
      );
    }

    let bootstrapError = null;
    try {
      await ig.launcher.preLoginSync();
    } catch (error) {
      bootstrapError = error;
    }

    // Some Instagram responses may carry the key headers even when their
    // response body is not a successful status. The SDK updates state from
    // headers before throwing; proceed only when both key fields are present.
    if (!hasPasswordEncryptionKey()) {
      const detail = bootstrapError?.message ? ` Detail: ${bootstrapError.message}` : '';
      throw new Error(
        `Instagram tidak memberikan password-encryption key melalui launcher/sync. `
        + `Login dihentikan sebelum account.login() agar tidak memanggil qe/sync yang sudah usang dan agar password tidak dikirim.${detail}`
      );
    }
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
