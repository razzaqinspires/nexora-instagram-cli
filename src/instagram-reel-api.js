import fs from 'node:fs';
import path from 'node:path';
import { isIP } from 'node:net';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { normalizeInstagramUrl } from './instagram-utils.js';

function assertPublicHttpsUrl(value, label) {
  let parsed;
  try {
    parsed = new URL(String(value));
  } catch {
    throw new Error(label + ' bukan URL yang valid.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !hostname) {
    throw new Error(label + ' harus menggunakan URL HTTPS tanpa kredensial.');
  }
  if (isIP(hostname) || hostname === 'localhost' || hostname.endsWith('.localhost')
    || hostname.endsWith('.local') || hostname.endsWith('.internal') || hostname.endsWith('.lan')) {
    throw new Error(label + ' harus menggunakan hostname publik.');
  }
  return parsed;
}

export function isInstagramReelUrl(rawUrl) {
  try {
    const normalized = normalizeInstagramUrl(rawUrl);
    return /^\/(?:reel|reels)\/[A-Za-z0-9_-]+\/?$/i.test(new URL(normalized).pathname);
  } catch {
    return false;
  }
}

export function extractDirectMediaUrl(payload) {
  const candidates = [
    payload?.data?.url,
    payload?.data?.data?.url,
    payload?.data?.data?.video_url,
    payload?.data?.videoUrl,
    payload?.data?.download_url,
    payload?.result?.url,
    payload?.url
  ];
  return candidates.find(value => typeof value === 'string' && value.trim())?.trim() || null;
}

async function fetchFollowingSafeRedirects(fetchImpl, initialUrl, { signal, headers, sameOrigin = false } = {}) {
  let current = assertPublicHttpsUrl(initialUrl, 'URL request');
  const initialOrigin = current.origin;
  for (let redirects = 0; redirects <= 4; redirects += 1) {
    const response = await fetchImpl(current, {
      method: 'GET',
      redirect: 'manual',
      headers,
      signal
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers?.get?.('location');
    if (!location) throw new Error('Server mengembalikan redirect tanpa Location.');
    const next = assertPublicHttpsUrl(new URL(location, current).toString(), 'URL redirect');
    if (sameOrigin && next.origin !== initialOrigin) {
      throw new Error('Redirect endpoint Reel API menuju origin yang tidak diizinkan.');
    }
    try { await response.body?.cancel(); } catch {}
    current = next;
  }
  throw new Error('Terlalu banyak redirect saat mengakses Reel API.');
}

function mediaExtension(contentType) {
  const type = String(contentType || '').split(';')[0].trim().toLowerCase();
  const extensions = {
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'video/x-m4v': 'm4v',
    'video/x-matroska': 'mkv',
    'application/octet-stream': 'mp4'
  };
  return extensions[type] || null;
}

export async function downloadInstagramReelWithApi(rawUrl, destination, {
  endpoint,
  timeoutMs = 30000,
  maxFileSizeMB = 250,
  fetchImpl = globalThis.fetch
} = {}) {
  if (!isInstagramReelUrl(rawUrl)) {
    throw new Error('Reel API hanya menerima URL Reel Instagram publik, bukan post, profil, atau story.');
  }
  if (typeof fetchImpl !== 'function') throw new Error('Runtime Node.js tidak menyediakan fetch; gunakan Node.js 20+.');
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) {
    throw new Error('Timeout Reel API harus 1000 sampai 120000 ms.');
  }
  if (!Number.isFinite(maxFileSizeMB) || maxFileSizeMB <= 0) {
    throw new Error('Batas ukuran file harus lebih besar dari 0 MB.');
  }

  const instagramUrl = normalizeInstagramUrl(rawUrl);
  const shortcode = new URL(instagramUrl).pathname.match(/^\/(?:reel|reels)\/([A-Za-z0-9_-]+)\/?$/i)?.[1];
  const endpointUrl = assertPublicHttpsUrl(endpoint, 'Endpoint Reel API');
  endpointUrl.searchParams.set('url', instagramUrl);
  const maxBytes = Math.floor(maxFileSizeMB * 1024 * 1024);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Timeout mengakses Reel API.')), timeoutMs);
  timer.unref?.();

  try {
    const apiResponse = await fetchFollowingSafeRedirects(fetchImpl, endpointUrl, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
      sameOrigin: true
    });

    let payload;
    try {
      payload = await apiResponse.json();
    } catch {
      throw new Error('Endpoint Reel API tidak mengembalikan JSON yang valid.');
    }
    if (!apiResponse.ok || payload?.success === false || payload?.status === 'error') {
      const message = payload?.error || payload?.message || payload?.data?.message || ('HTTP ' + apiResponse.status);
      throw new Error('Reel API menolak permintaan: ' + String(message).slice(0, 240));
    }

    const mediaUrl = extractDirectMediaUrl(payload);
    if (!mediaUrl) throw new Error('Respons Reel API tidak berisi data.url yang dapat diunduh.');
    const mediaResponse = await fetchFollowingSafeRedirects(fetchImpl, mediaUrl, {
      signal: controller.signal,
      headers: { accept: 'video/*,application/octet-stream;q=0.9,*/*;q=0.1' }
    });
    if (!mediaResponse.ok) throw new Error('Download media dari Reel API gagal: HTTP ' + mediaResponse.status);

    const extension = mediaExtension(mediaResponse.headers?.get?.('content-type'));
    if (!extension) throw new Error('URL hasil Reel API tidak mengembalikan media video yang didukung.');
    if (!mediaResponse.body) throw new Error('Response video kosong.');

    const contentLength = Number(mediaResponse.headers?.get?.('content-length') || 0);
    if (contentLength > maxBytes) throw new Error('File hasil Reel API melebihi download.maxFileSizeMB.');

    fs.mkdirSync(destination, { recursive: true, mode: 0o700 });
    const outputPath = path.join(destination, 'instagram-reel-' + shortcode + '-' + Date.now() + '.' + extension);
    let receivedBytes = 0;
    const sizeGuard = new Transform({
      transform(chunk, encoding, callback) {
        receivedBytes += chunk.length;
        if (receivedBytes > maxBytes) {
          callback(new Error('File hasil Reel API melebihi download.maxFileSizeMB.'));
          return;
        }
        callback(null, chunk);
      }
    });

    try {
      await pipeline(
        Readable.fromWeb(mediaResponse.body),
        sizeGuard,
        fs.createWriteStream(outputPath, { flags: 'wx', mode: 0o600 }),
        { signal: controller.signal }
      );
    } catch (error) {
      await fs.promises.rm(outputPath, { force: true }).catch(() => {});
      throw error;
    }
    if (receivedBytes === 0) {
      await fs.promises.rm(outputPath, { force: true }).catch(() => {});
      throw new Error('Reel API mengembalikan file video kosong.');
    }

    return { files: [outputPath], sourceUrl: mediaUrl };
  } finally {
    clearTimeout(timer);
  }
}
