import test from 'node:test';
import assert from 'node:assert/strict';
import {
  performDirectInstagramLogin,
  formatInstagramLoginFailure,
  assertLoggedInIdentity
} from '../src/instagram-login-flow.js';

test('launcher bootstrap runs before account.login and supplies both encryption key fields', async () => {
  const expectedUser = { username: 'xarvionex', pk: '12345' };
  const calls = [];
  const ig = {
    state: { passwordEncryptionKeyId: null, passwordEncryptionPubKey: null },
    launcher: {
      async preLoginSync() {
        calls.push('launcher.preLoginSync');
        this.state.passwordEncryptionKeyId = '10';
        this.state.passwordEncryptionPubKey = 'test-public-key';
      }
    },
    account: {
      async login(username, password) {
        calls.push({ username, password });
        return expectedUser;
      }
    },
    simulate: {
      preLoginFlow() { throw new Error('must not be called'); },
      postLoginFlow() { throw new Error('must not be called'); }
    }
  };
  ig.launcher.state = ig.state;

  const result = await performDirectInstagramLogin(ig, 'xarvionex', 'test-password');
  assert.equal(result, expectedUser);
  assert.deepEqual(calls, [
    'launcher.preLoginSync',
    { username: 'xarvionex', password: 'test-password' }
  ]);
});

test('existing encryption key skips launcher bootstrap', async () => {
  let bootstrapCalls = 0;
  let loginCalls = 0;
  const ig = {
    state: { passwordEncryptionKeyId: '10', passwordEncryptionPubKey: 'cached-public-key' },
    launcher: { async preLoginSync() { bootstrapCalls++; } },
    account: { async login() { loginCalls++; return { username: 'xarvionex' }; } }
  };
  await performDirectInstagramLogin(ig, 'xarvionex', 'password');
  assert.equal(bootstrapCalls, 0);
  assert.equal(loginCalls, 1);
});

test('missing launcher key fails closed before sending password to account.login', async () => {
  let loginCalls = 0;
  const ig = {
    state: { passwordEncryptionKeyId: null, passwordEncryptionPubKey: null },
    launcher: { async preLoginSync() { throw new Error('POST /api/v1/launcher/sync/ - 404'); } },
    account: { async login() { loginCalls++; return {}; } }
  };
  await assert.rejects(
    performDirectInstagramLogin(ig, 'xarvionex', 'sensitive-password'),
    /tidak memberikan password-encryption key melalui launcher\/sync/
  );
  assert.equal(loginCalls, 0);
});

test('launcher error is tolerated only when both encryption key fields were populated from response headers', async () => {
  const calls = [];
  const ig = {
    state: { passwordEncryptionKeyId: null, passwordEncryptionPubKey: null },
    launcher: {
      async preLoginSync() {
        this.state.passwordEncryptionKeyId = '10';
        this.state.passwordEncryptionPubKey = 'header-public-key';
        throw new Error('HTTP body status was not ok');
      }
    },
    account: { async login(username, password) { calls.push('login'); return { username }; } }
  };
  ig.launcher.state = ig.state;
  const user = await performDirectInstagramLogin(ig, 'xarvionex', 'password');
  assert.equal(user.username, 'xarvionex');
  assert.deepEqual(calls, ['login']);
});

test('direct login rejects a malformed client without attempting simulation', async () => {
  await assert.rejects(
    performDirectInstagramLogin({}, 'xarvionex', 'password'),
    /does not expose account\.login/
  );
});

test('app-version rejection is reported as client compatibility, not bad password', () => {
  const message = formatInstagramLoginFailure({
    message: 'POST /api/v1/accounts/login/ - 400 Bad Request; Your version of Instagram is out of date.'
  });
  assert.match(message, /menolak versi\/identitas aplikasi klien/i);
  assert.match(message, /bukan bukti bahwa password salah/i);
  assert.match(message, /Jangan mengulang login berkali-kali/i);
});


test('identity validation accepts the requested username case-insensitively', () => {
  const user = { username: 'Xarvionex' };
  assert.equal(assertLoggedInIdentity(user, 'xarvionex'), user);
});

test('identity validation rejects a different account before session persistence', () => {
  assert.throws(
    () => assertLoggedInIdentity({ username: 'another_account' }, 'xarvionex'),
    /Identitas hasil login tidak cocok/
  );
});

test('identity validation rejects login responses without username', () => {
  assert.throws(
    () => assertLoggedInIdentity({}, 'xarvionex'),
    /tanpa username/
  );
});
