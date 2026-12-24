import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTerminalLine, formatCommandForLog, rainbow } from '../src/terminal-logger.js';
test('terminal logger emits plain text when color is disabled', () => {
  assert.equal(formatTerminalLine('[12:30:00] [DISCOVERY] started', { color: false }), '[12:30:00] [DISCOVERY] started');
});
test('terminal logger applies true-color spectrum to stage labels', () => {
  const line = formatTerminalLine('[12:30:00] [DISCOVERY] started', { color: true });
  assert.match(line, /\x1b\[38;2;/);
  const plain = line.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
  assert.match(plain, /DISCOVERY/);
  assert.match(plain, /started/);
});
test('terminal logger strips hostile control sequences before formatting', () => {
  const line = formatTerminalLine('[ERROR] bad\x1b]0;title\x07 message', { color: false });
  assert.equal(line, '[ERROR] bad message');
});
test('rainbow helper supports a deterministic no-color mode', () => {
  assert.equal(rainbow('NEXORA', { color: false }), 'NEXORA');
  assert.match(rainbow('NEXORA', { color: true }), /\x1b\[38;2;/);
});
test('command logger masks sensitive option values', () => {
  assert.equal(formatCommandForLog('auth', ['login', '--password', 'secret-value', '--token=abc']), 'auth login --password [REDACTED] --token=[REDACTED]');
});
