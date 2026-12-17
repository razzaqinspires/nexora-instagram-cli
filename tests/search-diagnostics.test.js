import test from 'node:test';
import assert from 'node:assert/strict';
import { classifySearchError, summarizeSearchAttempts } from '../src/search-diagnostics.js';

test('classifies HTTP responses as unavailable search sources', () => {
  assert.deepEqual(classifySearchError(Object.assign(new Error('HTTP 429'), { code: 'HTTP_429', statusCode: 429 })), {
    status: 'source_unavailable', code: 'HTTP_429', statusCode: 429
  });
});

test('classifies connectivity, timeout, and extraction outcomes separately', () => {
  assert.equal(classifySearchError(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })).status, 'network_error');
  assert.equal(classifySearchError(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })).status, 'network_error');
  assert.equal(classifySearchError(Object.assign(new Error('empty'), { code: 'NO_RESULTS' })).status, 'no_results');
  assert.equal(classifySearchError(Object.assign(new Error('no URLs extracted'), { code: 'NO_EXTRACTABLE_RESULTS' })).status, 'no_extractable_results');
});

test('summarizes only explicitly verified empty results as no_results', () => {
  assert.equal(summarizeSearchAttempts([
    { provider: 'bing', status: 'no_results' },
    { provider: 'google', status: 'no_results' }
  ]), 'no_results');
});

test('does not call parser extraction misses genuine empty search results', () => {
  assert.equal(summarizeSearchAttempts([
    { provider: 'bing', status: 'no_extractable_results' },
    { provider: 'google', status: 'no_extractable_results' }
  ]), 'no_extractable_results');
});

test('reports mixed connection failures and extraction misses as partial_unavailable', () => {
  assert.equal(summarizeSearchAttempts([
    { provider: 'duckduckgo', status: 'network_error' },
    { provider: 'bing', status: 'no_extractable_results' },
    { provider: 'google', status: 'no_extractable_results' }
  ]), 'partial_unavailable');
});

test('summarizes all connection failures as network_error', () => {
  assert.equal(summarizeSearchAttempts([
    { provider: 'bing', status: 'network_error' },
    { provider: 'google', status: 'network_error' }
  ]), 'network_error');
});

test('does not mistake a successful provider result for an empty search', () => {
  assert.equal(summarizeSearchAttempts([{ provider: 'bing', status: 'found', resultCount: 2 }]), 'found');
});
