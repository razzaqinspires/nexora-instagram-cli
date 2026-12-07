import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getRequestedAuthProvider,
  getAuthUsername,
  resolveVerificationProvider
} from '../src/auth-provider.js';

test('provider defaults to guarded auto mode and accepts explicit providers', () => {
  assert.equal(getRequestedAuthProvider(['login', 'xarvionex']), 'auto');
  assert.equal(getRequestedAuthProvider(['login', '--provider', 'python']), 'python');
  assert.equal(getRequestedAuthProvider(['login', 'xarvionex', '--provider', 'node']), 'node');
});

test('invalid provider is rejected before authentication starts', () => {
  assert.throws(() => getRequestedAuthProvider(['login', '--provider', 'anything']), /harus auto, node, atau python/);
});

test('username parser skips provider option and its value', () => {
  assert.equal(getAuthUsername(['login', '--provider', 'python', 'xarvionex', '--two-factor']), 'xarvionex');
  assert.equal(getAuthUsername(['login', 'xarvionex', '--provider', 'node']), 'xarvionex');
  assert.equal(getAuthUsername(['login', '--provider', 'python']), '');
});

test('verification follows registry when matching session exists', () => {
  assert.equal(resolveVerificationProvider({ activeProvider: 'python', pythonSessionExists: true, nodeSessionExists: true }), 'python');
  assert.equal(resolveVerificationProvider({ activeProvider: 'node', pythonSessionExists: true, nodeSessionExists: true }), 'node');
});

test('verification refuses to guess when both sessions exist without active registry', () => {
  assert.throws(() => resolveVerificationProvider({ nodeSessionExists: true, pythonSessionExists: true }), /registry tidak menentukan provider aktif/);
});

test('verification can select the only existing provider or explicit provider', () => {
  assert.equal(resolveVerificationProvider({ pythonSessionExists: true }), 'python');
  assert.equal(resolveVerificationProvider({ nodeSessionExists: true }), 'node');
  assert.equal(resolveVerificationProvider({ requested: 'node', nodeSessionExists: true, pythonSessionExists: true }), 'node');
  assert.equal(resolveVerificationProvider({ requested: 'python', nodeSessionExists: true, pythonSessionExists: true }), 'python');
  assert.equal(resolveVerificationProvider({}), null);
});
