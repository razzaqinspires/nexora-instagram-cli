import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDuckDuckGoEndpoints, extractDuckDuckGoResultLinks } from '../src/duckduckgo-search.js';

test('builds official DuckDuckGo endpoint fallbacks in preferred order', () => {
  const endpoints = buildDuckDuckGoEndpoints('site:instagram.com/reel/ robotic');
  assert.deepEqual(endpoints.map(url => url.hostname), ['html.duckduckgo.com', 'lite.duckduckgo.com', 'duckduckgo.com']);
  assert.ok(endpoints.every(url => url.searchParams.get('q') === 'site:instagram.com/reel/ robotic'));
});

test('extracts Instagram Reel links from classic DuckDuckGo HTML results', () => {
  const html = '<div class="result"><a class="result__a" href="https://www.instagram.com/reel/ABC123/">Robot &amp; Engine</a><a class="result__snippet">Short description</a></div>';
  assert.deepEqual(extractDuckDuckGoResultLinks(html), [{ url: 'https://www.instagram.com/reel/ABC123/', title: 'Robot & Engine', snippet: 'Short description' }]);
});

test('extracts Instagram Reel links from DuckDuckGo Lite markup and unwraps redirects', () => {
  const target = 'https://www.instagram.com/reel/LITE123/';
  const redirect = 'https://duckduckgo.com/l/?uddg=' + encodeURIComponent(target);
  const html = '<table><tr><td><a class="result-link" href="' + redirect + '">Lite result</a><a class="result-snippet">Lite caption</a></td></tr></table>';
  assert.deepEqual(extractDuckDuckGoResultLinks(html), [{ url: target, title: 'Lite result', snippet: 'Lite caption' }]);
});

test('ignores non-Instagram and duplicate results', () => {
  const html = '<div class="result"><a class="result__a" href="https://example.com/reel/1">External</a></div>'
    + '<div class="result"><a class="result__a" href="https://www.instagram.com/reel/ABC/">First</a></div>'
    + '<div class="result"><a class="result__a" href="https://www.instagram.com/reel/ABC/">Duplicate</a></div>';
  const results = extractDuckDuckGoResultLinks(html);
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'First');
});
