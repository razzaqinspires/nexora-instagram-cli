import test from 'node:test';
import assert from 'node:assert/strict';
import {
  performDirectInstagramLogin,
  formatInstagramLoginFailure,
  assertLoggedInIdentity
} from '../src/instagram-login-flow.js';

test('direct login calls account.login exactly once and returns its user', async () => {
  const expectedUser = { username: 'xarvionex', pk: '12345' };
  const calls = [];
  const ig = {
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

  const result = await performDirectInstagramLogin(ig, 'xarvionex', 'test-password');
  assert.equal(result, expectedUser);
  assert.deepEqual(calls, [{ username: 'xarvionex', password: 'test-password' }]);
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
