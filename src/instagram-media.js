import fs from 'node:fs';
import path from 'node:path';
import { runPythonInstagram, getPythonSessionPath } from './python-instagram-provider.js';

export async function downloadWithSavedSession(rawUrl, config, root, print = console.log) {
  if (config.session?.enabled !== true || config.session?.autoRestore !== true || config.session?.useForDownloads !== true) return null;
  if (!fs.existsSync(getPythonSessionPath(root))) return null;

  const outputRoot = path.isAbsolute(config.download.directory)
    ? config.download.directory
    : path.resolve(root, config.download.directory);
  fs.mkdirSync(outputRoot, { recursive: true, mode: 0o700 });
  const taskDir = path.join(outputRoot, `session-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(taskDir, { recursive: true, mode: 0o700 });

  const result = await runPythonInstagram('download', [
    '--url', rawUrl,
    '--directory', taskDir,
    '--max-files', String(config.download.maxFilesPerTarget || 20),
    '--max-size-mb', String(config.download.maxFileSizeMB || 250),
    ...(config.safety?.allowPrivateContent === true ? ['--allow-private'] : [])
  ], {
    root,
    timeoutMs: config.download.timeoutMs || 300_000,
    operation: 'Instagram authenticated download'
  });

  const files = (result.files || []).filter(file => typeof file === 'string' && fs.existsSync(file));
  if (!files.length) throw new Error('Python session provider returned no existing media files.');
  files.forEach(file => print(`[OK] ${path.basename(file)}`));
  print(`[SESSION] Download berhasil melalui instagrapi CAA untuk @${result.username || 'akun aktif'}.`);
  if (result.metadataPath) print(`[METADATA] ${result.metadataPath}`);
  if (result.captionPath) print(`[CAPTION] Teks lengkap disimpan: ${result.captionPath}`);
  const hashtags = Array.isArray(result.hashtags) ? result.hashtags : [];
  print(`[HASHTAGS] ${hashtags.length} hashtag berhasil diekstrak.`);
  return {
    files,
    caption: result.caption || '',
    hashtags,
    metadataPath: result.metadataPath || '',
    captionPath: result.captionPath || '',
    sourceMetadata: result.sourceMetadata || null
  };
}

export async function fetchInstagramSourceCaption(rawUrl, config, root) {
  if (config.session?.enabled !== true || config.session?.autoRestore !== true || config.session?.useForDownloads !== true) return '';
  if (!fs.existsSync(getPythonSessionPath(root))) return '';
  const result = await runPythonInstagram('caption', ['--url', rawUrl], {
    root,
    timeoutMs: config.download.timeoutMs || 300_000,
    operation: 'Instagram caption lookup'
  });
  return result.caption || '';
}

export async function searchInstagramHashtagReels(hashtags, config, root) {
  if (config.session?.enabled !== true
    || config.session?.autoRestore !== true
    || config.search?.useAuthenticatedHashtagSearch !== true) return null;
  if (!Array.isArray(hashtags) || hashtags.length === 0) return null;
  if (!fs.existsSync(getPythonSessionPath(root))) return null;

  const limit = Math.min(50, Math.max(1, Number(config.discovery?.candidatesPerHashtag) || 8));
  const delayMs = Math.min(60_000, Math.max(1000, Number(config.search.authenticatedHashtagDelayMs) || 5000));
  const timeoutMs = Math.max(
    Number(config.search.timeoutMs) || 20_000,
    (hashtags.length - 1) * delayMs + 60_000
  );
  const result = await runPythonInstagram('search-hashtag-reels', [
    '--hashtags',
    ...hashtags,
    '--limit', String(limit),
    '--delay-ms', String(delayMs)
  ], {
    root,
    timeoutMs,
    operation: 'Instagram authenticated hashtag Reel search'
  });

  return {
    authenticatedAs: result.username || '',
    hashtags: Array.isArray(result.hashtags) ? result.hashtags : []
  };
}

export async function listInstagramSavedReels(config, root) {
  if (config.session?.enabled !== true || config.session?.autoRestore !== true) return null;
  if (config.discovery?.savedReels?.enabled !== true) return null;
  if (!fs.existsSync(getPythonSessionPath(root))) return null;

  const limit = Math.min(50, Math.max(1, Number(config.discovery.savedReels.limit) || 20));
  const result = await runPythonInstagram('list-saved-reels', [
    '--limit', String(limit)
  ], {
    root,
    timeoutMs: Math.max(Number(config.search?.timeoutMs) || 20_000, 60_000),
    operation: 'Instagram saved Reels listing'
  });

  return {
    authenticatedAs: result.username || '',
    collectionCount: Number(result.collectionCount || 0),
    scannedCollectionCount: Number(result.scannedCollectionCount || 0),
    inspectedCount: Number(result.inspectedCount || 0),
    resultCount: Number(result.resultCount || 0),
    skippedCount: Number(result.skippedCount || 0),
    status: result.status || 'empty',
    results: Array.isArray(result.results) ? result.results : []
  };
}

export async function searchInstagramUsers(query, config, root) {
  if (config.session?.enabled !== true || config.session?.autoRestore !== true || config.search?.useAuthenticatedUserSearch !== true) return null;
  if (!fs.existsSync(getPythonSessionPath(root))) return null;
  const result = await runPythonInstagram('search-users', [
    '--query', query,
    '--limit', String(config.search.authenticatedUserSearchLimit || config.target.maxResults || 10)
  ], {
    root,
    timeoutMs: config.search.timeoutMs || 20_000,
    operation: 'Instagram account search'
  });
  return (result.results || []).slice(0, config.target.maxResults).map(user => ({
    username: user.username,
    fullName: user.fullName || '',
    isPrivate: Boolean(user.isPrivate),
    followers: user.followers ?? null,
    profileUrl: user.profileUrl
  }));
}
