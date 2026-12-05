import test from 'node:test';
import assert from 'node:assert/strict';
import {
  performDirectInstagramLogin,
  formatInstagramLoginFailure,
  assertLoggedInIdentity,
  probeInstagramLoginBootstrap,
  summarizeInstagramError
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


test('launcher probe validates the key stage without invoking account.login', async () => {
  let loginCalls = 0;
  const ig = {
    state: { passwordEncryptionKeyId: null, passwordEncryptionPubKey: null },
    launcher: {
      async preLoginSync() {
        this.state.passwordEncryptionKeyId = '10';
        this.state.passwordEncryptionPubKey = 'launcher-key';
      }
    },
    account: { async login() { loginCalls += 1; } }
  };
  ig.launcher.state = ig.state;
  const result = await probeInstagramLoginBootstrap(ig);
  assert.equal(result.attempted, true);
  assert.equal(result.keyAvailable, true);
  assert.equal(loginCalls, 0);
});

test('diagnostic error summary excludes raw response bodies and sensitive text', () => {
  const result = summarizeInstagramError({
    name: 'IgResponseError',
    message: 'POST /api/v1/launcher/sync/ - 404 Not Found; password=do-not-print',
    response: { statusCode: 404, body: { error_type: 'endpoint_not_found', access_token: 'secret-token' } }
  });
  assert.equal(result.statusCode, 404);
  assert.equal(result.route, '/api/v1/launcher/sync/');
  assert.equal(result.errorType, 'endpoint_not_found');
  assert.doesNotMatch(JSON.stringify(result), /do-not-print|secret-token/);
});

test('old app version diagnosis includes SDK build but never echoes response payload', () => {
  const message = formatInstagramLoginFailure({
    message: 'POST /api/v1/accounts/login/ - 400 Bad Request; Your version of Instagram is out of date. secret=password'
  }, { appVersion: '222.0.0.13.114', appVersionCode: '350696709' });
  assert.match(message, /appVersion 222\.0\.0\.13\.114/);
  assert.match(message, /endpoint login legacy/i);
  assert.doesNotMatch(message, /secret=password/);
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

test('diagnostics inspect nested causes and preserve safe transport codes when outer Error is generic', () => {
  const root = Object.assign(new Error('socket failure'), { code: 'ECONNRESET' });
  const outer = new Error('', { cause: root });
  const result = summarizeInstagramError(outer);
  assert.equal(result.errorClass, 'Error');
  assert.equal(result.errorCode, 'ECONNRESET');
  assert.equal(result.statusCode, null);
  assert.doesNotMatch(JSON.stringify(result), /socket failure/);
});

test('diagnostics read nested HTTP response metadata without exposing arbitrary payloads', () => {
  const inner = Object.assign(new Error('request rejected'), {
    name: 'IgResponseError',
    response: {
      statusCode: 403,
      request: { path: '/api/v1/accounts/login/' },
      body: { error_type: 'login_required', message: 'private-body', password: 'secret' }
    }
  });
  const outer = new Error('wrapped failure', { cause: inner });
  const result = summarizeInstagramError(outer);
  assert.equal(result.statusCode, 403);
  assert.equal(result.route, '/api/v1/accounts/login/');
  assert.equal(result.errorType, 'login_required');
  assert.equal(result.errorClass, 'Error');
  assert.doesNotMatch(JSON.stringify(result), /private-body|secret|wrapped failure/);
});
