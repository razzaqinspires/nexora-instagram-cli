import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectProcessLiveness } from '../src/autopilot-process.js';

function fixtureOptions({
  killCode,
  procTarget = 'missing',
  procSelf = true,
  procError = 'ENOENT',
  psPids = [999],
  psStatus = 0,
  psError = null,
  selfPid = 999,
  platform = 'linux'
} = {}) {
  return {
    kill() {
      if (killCode) throw Object.assign(new Error(killCode), { code: killCode });
    },
    statSync(file) {
      if (file.endsWith('/self/stat') && procSelf) return {};
      if (file.endsWith('/self/stat') && !procSelf) {
        throw Object.assign(new Error('procfs self unavailable'), { code: procError });
      }
      if (file.endsWith('/5310/stat') && procTarget === 'present') return {};
      throw Object.assign(new Error('not found'), { code: procError });
    },
    runProcessList(command, args, options) {
      assert.equal(command, 'ps');
      assert.deepEqual(args, ['-A']);
      assert.equal(options.encoding, 'utf8');
      return {
        status: psStatus,
        error: psError,
        stdout: 'USER PID PPID NAME\n' +
          psPids.map(pid => 'u0_a123 ' + pid + ' 1 node').join('\n') + '\n'
      };
    },
    selfPid,
    platform
  };
}

test('process.kill success means the PID is active', () => {
  assert.equal(inspectProcessLiveness(5310, fixtureOptions()), 'alive');
});

test('ESRCH means the PID is absent without requiring platform fallbacks', () => {
  assert.equal(inspectProcessLiveness(5310, fixtureOptions({ killCode: 'ESRCH' })), 'dead');
});

test('EPERM plus visible procfs target means the PID is active', () => {
  assert.equal(inspectProcessLiveness(5310, fixtureOptions({ killCode: 'EPERM', procTarget: 'present' })), 'alive');
});

test('Termux EPERM plus absent procfs target and complete ps list means stale PID', () => {
  assert.equal(inspectProcessLiveness(5310, fixtureOptions({ killCode: 'EPERM' })), 'dead');
});

test('EPERM plus ps listing target PID remains active if procfs target is hidden', () => {
  assert.equal(inspectProcessLiveness(5310, fixtureOptions({ killCode: 'EPERM', psPids: [999, 5310] })), 'alive');
});

test('EPERM with process list that cannot see caller remains unknown', () => {
  assert.equal(inspectProcessLiveness(5310, fixtureOptions({ killCode: 'EPERM', selfPid: 777 })), 'unknown');
});

test('EPERM with unavailable procfs remains unknown', () => {
  assert.equal(inspectProcessLiveness(5310, fixtureOptions({ killCode: 'EPERM', procSelf: false, procError: 'EACCES' })), 'unknown');
});

test('EPERM with process-list command failure remains unknown', () => {
  assert.equal(inspectProcessLiveness(5310, fixtureOptions({ killCode: 'EPERM', psStatus: 1 })), 'unknown');
  assert.equal(inspectProcessLiveness(5310, fixtureOptions({ killCode: 'EPERM', psError: new Error('ps unavailable') })), 'unknown');
});

test('EPERM outside Linux/Android remains unknown', () => {
  assert.equal(inspectProcessLiveness(5310, fixtureOptions({ killCode: 'EPERM', platform: 'darwin' })), 'unknown');
});

test('malformed PID is never considered absent', () => {
  assert.equal(inspectProcessLiveness(0, fixtureOptions({ killCode: 'ESRCH' })), 'unknown');
  assert.equal(inspectProcessLiveness(Number.NaN, fixtureOptions({ killCode: 'ESRCH' })), 'unknown');
});
