export function normalizeInstagramUrl(raw, allowedHosts = ['instagram.com', 'www.instagram.com', 'm.instagram.com']) {
  let parsed;
  try {
    parsed = new URL(String(raw).trim());
  } catch {
    throw new Error('URL tidak valid. Masukkan URL Instagram lengkap.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const allowed = allowedHosts.map(host => String(host).toLowerCase().replace(/^www\./, ''));
  if (!allowed.includes(hostname)) throw new Error('Domain tidak diizinkan. Hanya URL Instagram yang diterima.');
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Protokol URL harus HTTP atau HTTPS.');
  if (parsed.username || parsed.password) throw new Error('URL dengan username/password tertanam tidak diizinkan.');

  parsed.search = '';
  parsed.hash = '';
  parsed.hostname = 'www.instagram.com';
  parsed.protocol = 'https:';
  return parsed.toString();
}

export function extractShortcode(rawUrl, allowedHosts = ['instagram.com', 'www.instagram.com', 'm.instagram.com']) {
  const url = new URL(normalizeInstagramUrl(rawUrl, allowedHosts));
  const match = url.pathname.match(/^\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)\/?$/i);
  if (!match) throw new Error('URL harus berupa link post, reel, atau IGTV yang memiliki shortcode.');
  return match[1];
}

export function shortcodeToMediaId(shortcode) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let id = 0n;
  for (const character of String(shortcode)) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) throw new Error('Shortcode Instagram tidak valid.');
    id = (id * 64n) + BigInt(digit);
  }
  return id.toString();
}

export function safeName(value) {
  return String(value || 'instagram-media')
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[_\.]+|[_\.]+$/g, '')
    .slice(0, 80) || 'instagram-media';
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function parseSelection(selection, resultCount, maxCount = resultCount) {
  const input = String(selection || '').trim().toLowerCase();
  if (!input) return [];
  if (input === 'all') return Array.from({ length: Math.min(resultCount, maxCount) }, (_, index) => index);
  const indexes = [...new Set(input.split(',').map(part => Number.parseInt(part.trim(), 10) - 1))]
    .filter(index => Number.isInteger(index) && index >= 0 && index < resultCount);
  return indexes.slice(0, maxCount);
}
