import test from 'node:test';
import assert from 'node:assert/strict';
import { classifySearchError, summarizeSearchAttempts } from '../src/search-diagnostics.js';

test('classifies an HTTP response as an unavailable search source', () => {
  assert.deepEqual(classifySearchError(Object.assign(new Error('HTTP 429'), { code: 'HTTP_429', statusCode: 429 })), {
    status: 'source_unavailable', code: 'HTTP_429', statusCode: 429
  });
});

test('classifies connectivity and timeout errors separately from empty results', () => {
  assert.equal(classifySearchError(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })).status, 'network_error');
  assert.equal(classifySearchError(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })).status, 'network_error');
  assert.equal(classifySearchError(Object.assign(new Error('no results'), { code: 'NO_RESULTS' })).status, 'no_results');
});

test('summarizes reachable providers with no results as no_results', () => {
  assert.equal(summarizeSearchAttempts([
    { provider: 'bing', status: 'no_results' },
    { provider: 'google', status: 'source_unavailable' }
  ]), 'no_results');
});

test('summarizes all unavailable providers distinctly', () => {
  assert.equal(summarizeSearchAttempts([
    { provider: 'bing', status: 'source_unavailable' },
    { provider: 'google', status: 'source_unavailable' }
  ]), 'source_unavailable');
});

test('summarizes all connection failures as network_error', () => {
  assert.equal(summarizeSearchAttempts([
    { provider: 'bing', status: 'network_error' },
    { provider: 'google', status: 'network_error' }
  ]), 'network_error');
});

test('does not mistake a successful provider result for an empty search', () => {
  assert.equal(summarizeSearchAttempts([
    { provider: 'bing', status: 'found', resultCount: 2 }
  ]), 'found');
});
