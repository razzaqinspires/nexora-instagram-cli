import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { restoreInstagramSession, getInstagramSessionStatus, persistInstagramSession } from './instagram-session.js';
import { extractShortcode, shortcodeToMediaId, safeName, formatBytes } from './instagram-utils.js';
import { extractSourceCaption } from './instagram-caption.js';

function getShortcode(rawUrl, config) {
  return extractShortcode(rawUrl, config.safety.allowedHosts);
}

function pickVariant(variants, quality) {
  if (!Array.isArray(variants) || variants.length === 0) return null;
  const maxHeight = ['1080', '720', '480'].includes(String(quality))
    ? Number(quality)
    : Infinity;
  const eligible = variants.filter(item => item?.url && (!item.height || item.height <= maxHeight));
  const candidates = eligible.length ? eligible : variants.filter(item => item?.url);
  return candidates.sort((a, b) => {
    const aPixels = (a.width || 0) * (a.height || 0);
    const bPixels = (b.width || 0) * (b.height || 0);
    return bPixels - aPixels;
  })[0] || null;
}

function mediaAsset(item, quality) {
  const isVideo = Number(item?.media_type) === 2 || (Array.isArray(item?.video_versions) && item.video_versions.length > 0);
  if (isVideo) {
    const video = pickVariant(item.video_versions, quality);
    if (video) return { url: video.url, extension: '.mp4', kind: 'video' };
  }
  const image = pickVariant(item?.image_versions2?.candidates, quality);
  if (image) return { url: image.url, extension: '.jpg', kind: 'image' };
  return null;
}

function isAllowedCdn(urlString) {
  try {
    const url = new URL(urlString);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:'
      && (host === 'cdninstagram.com'
        || host.endsWith('.cdninstagram.com')
        || host === 'fbcdn.net'
        || host.endsWith('.fbcdn.net'));
  } catch {
    return false;
  }
}

async function streamAsset(assetUrl, destination, maxBytes, timeoutMs) {
  if (!isAllowedCdn(assetUrl)) throw new Error('URL media mengarah ke host CDN yang tidak diizinkan.');

  const response = await fetch(assetUrl, {
    headers: { referer: 'https://www.instagram.com/' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok || !response.body) {
    throw new Error(`CDN media merespons HTTP ${response.status}.`);
  }
  if (!isAllowedCdn(response.url || assetUrl)) {
    throw new Error('Redirect CDN ke host yang tidak diizinkan.');
  }

  const declaredSize = Number(response.headers.get('content-length') || 0);
  if (declaredSize > maxBytes) throw new Error('Media melebihi batas ukuran file konfigurasi.');

  let downloaded = 0;
  const limiter = new Transform({
    transform(chunk, encoding, callback) {
      downloaded += chunk.length;
      if (downloaded > maxBytes) {
        callback(new Error('Media melebihi batas ukuran file konfigurasi.'));
        return;
      }
      callback(null, chunk);
    }
  });

  try {
    await pipeline(
      Readable.fromWeb(response.body),
      limiter,
      fs.createWriteStream(destination, { flags: 'wx' })
    );
    return downloaded;
  } catch (error) {
    await fs.promises.rm(destination, { force: true }).catch(() => {});
    throw error;
  }
}

export async function downloadWithSavedSession(rawUrl, config, root, print) {
  if (config.session?.enabled !== true || config.session?.autoRestore !== true || config.session?.useForDownloads !== true) return null;
  const status = await getInstagramSessionStatus(config, root);
  if (!status.exists) return null;

  const restored = await restoreInstagramSession(config, root, { quiet: true });
  if (!restored) return null;

  const shortcode = getShortcode(rawUrl, config);
  const mediaId = shortcodeToMediaId(shortcode);
  const response = await restored.ig.media.info(mediaId);
  if (config.session?.saveAfterRequests === true) {
    await persistInstagramSession(restored.ig, config, root);
  }
  const item = response?.items?.find(candidate => candidate.code === shortcode)
    || response?.items?.[0]
    || response?.media
    || null;

  if (!item) throw new Error('Instagram tidak mengembalikan metadata media untuk URL ini.');
  if (item.user?.is_private && config.safety.allowPrivateContent !== true) {
    throw new Error('Pemilik konten adalah akun privat. Set safety.allowPrivateContent=true hanya bila kamu memang memiliki izin akses dan penyimpanan konten tersebut.');
  }

  const sourceCaption = extractSourceCaption(item);
  const mediaItems = Array.isArray(item.carousel_media) && item.carousel_media.length
    ? item.carousel_media
    : [item];
  const outputRoot = path.isAbsolute(config.download.directory)
    ? config.download.directory
    : path.resolve(root, config.download.directory);
  const taskDir = path.join(outputRoot, `session-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`);
  fs.mkdirSync(taskDir, { recursive: true });

  const username = safeName(item.user?.username || 'instagram');
  const saved = [];
  const maxBytes = config.download.maxFileSizeMB * 1024 * 1024;
  const maxFiles = Math.min(mediaItems.length, config.download.maxFilesPerTarget || 20);

  for (let index = 0; index < maxFiles; index += 1) {
    const asset = mediaAsset(mediaItems[index], config.download.quality);
    if (!asset) continue;
    const filename = `${username}_${safeName(shortcode)}_${String(index + 1).padStart(2, '0')}${asset.extension}`;
    const destination = path.join(taskDir, filename);
    const size = await streamAsset(asset.url, destination, maxBytes, config.download.timeoutMs);
    saved.push({ path: destination, size, kind: asset.kind });
    print(`[OK] ${filename} (${formatBytes(size)})`);
  }

  if (saved.length === 0) throw new Error('Tidak ada varian foto/video yang dapat diunduh pada media ini.');
  print(`[SESSION] Berhasil mengunduh ${saved.length} file menggunakan sesi Instagram tersimpan.`);
  return { files: saved.map(item => item.path), caption: sourceCaption };
}

export async function fetchInstagramSourceCaption(rawUrl, config, root) {
  if (config.session?.enabled !== true || config.session?.autoRestore !== true || config.session?.useForDownloads !== true) return '';
  const status = await getInstagramSessionStatus(config, root);
  if (!status.exists) return '';
  const restored = await restoreInstagramSession(config, root, { quiet: true });
  if (!restored) return '';
  const shortcode = getShortcode(rawUrl, config);
  const mediaId = shortcodeToMediaId(shortcode);
  const response = await restored.ig.media.info(mediaId);
  if (config.session?.saveAfterRequests === true) {
    await persistInstagramSession(restored.ig, config, root);
  }
  const item = response?.items?.find(candidate => candidate.code === shortcode)
    || response?.items?.[0]
    || response?.media
    || null;
  return extractSourceCaption(item);
}

export async function searchInstagramUsers(query, config, root) {
  if (config.session?.enabled !== true || config.session?.autoRestore !== true || config.search?.useAuthenticatedUserSearch !== true) return null;
  const status = await getInstagramSessionStatus(config, root);
  if (!status.exists) return null;
  const restored = await restoreInstagramSession(config, root, { quiet: true });
  if (!restored) return null;

  const clean = query.replace(/^@/, '').trim();
  const response = await restored.ig.user.search(clean);
  if (config.session?.saveAfterRequests === true) {
    await persistInstagramSession(restored.ig, config, root);
  }
  return (response.users || []).slice(0, config.target.maxResults).map(user => ({
    username: user.username,
    fullName: user.full_name || '',
    isPrivate: Boolean(user.is_private),
    followers: user.follower_count ?? null,
    profileUrl: `https://www.instagram.com/${user.username}/`
  }));
}

