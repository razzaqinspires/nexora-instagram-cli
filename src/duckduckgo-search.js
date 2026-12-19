import { parseSearchHtml, findElements, findFirst, hasClass, textContent, closestElement } from './search-html.js';

const DUCKDUCKGO_ENDPOINTS = [
  'https://html.duckduckgo.com/html/',
  'https://lite.duckduckgo.com/lite/',
  'https://duckduckgo.com/html/'
];

/** Official endpoints: existing full HTML first, then Lite and root-host fallback. */
export function buildDuckDuckGoEndpoints(query) {
  return DUCKDUCKGO_ENDPOINTS.map(endpoint => {
    const url = new URL(endpoint);
    url.searchParams.set('q', String(query ?? ''));
    return url;
  });
}

function unwrapDuckDuckGoUrl(href) {
  try {
    const url = new URL(href, 'https://html.duckduckgo.com');
    for (const key of ['uddg', 'url', 'q']) {
      const target = url.searchParams.get(key);
      if (target && /^https:\/\/(?:www\.)?instagram\.com\//i.test(target)) return target;
    }
    return url.toString();
  } catch {
    return href;
  }
}

/** Supports classic HTML and DuckDuckGo Lite result markup. URL policy remains with the caller. */
export function extractDuckDuckGoResultLinks(html) {
  const document = parseSearchHtml(html);
  const anchors = findElements(document, node => node.name === 'a'
    && (hasClass(node, 'result__a') || hasClass(node, 'result-link')));
  const results = [];
  const seen = new Set();
  for (const anchor of anchors) {
    const href = unwrapDuckDuckGoUrl(anchor.attribs?.href || '');
    if (!/^https:\/\/(?:www\.)?instagram\.com\//i.test(href) || seen.has(href)) continue;
    seen.add(href);
    const container = closestElement(anchor, node => node.name === 'tr' || hasClass(node, 'result'));
    const snippetNode = container && findFirst(container, node => hasClass(node, 'result__snippet') || hasClass(node, 'result-snippet'));
    results.push({ url: href, title: textContent(anchor).trim() || href, snippet: textContent(snippetNode).trim() });
  }
  return results;
}
