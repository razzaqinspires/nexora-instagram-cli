import fs from 'node:fs';
import path from 'node:path';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.webm']);

function even(value) {
  const rounded = Math.round(Number(value));
  return Math.max(2, rounded - (rounded % 2));
}

export function buildWatermarkRenderPlan({
  width,
  height,
  opacity = 0.5,
  sizeRelative = 0.42,
  marginRelative = 0.035
}) {
  const videoWidth = Number(width);
  const videoHeight = Number(height);
  if (!Number.isFinite(videoWidth) || !Number.isFinite(videoHeight) || videoWidth < 2 || videoHeight < 2) {
    throw new Error('Resolusi video tidak valid untuk proses watermark.');
  }
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
    throw new Error('branding.opacity harus berada pada rentang 0 sampai 1.');
  }
  if (!Number.isFinite(sizeRelative) || sizeRelative < 0.2 || sizeRelative > 0.65) {
    throw new Error('branding.sizeRelative harus berada pada rentang 0.20 sampai 0.65 agar lock-up satu baris tetap terbaca.');
  }
  if (!Number.isFinite(marginRelative) || marginRelative < 0.005 || marginRelative > 0.2) {
    throw new Error('branding.marginRelative harus berada pada rentang 0.005 sampai 0.2.');
  }

  // Base watermark size and offset on the shorter video edge. This keeps the
  // perceived logo scale consistent on 1:1, portrait/Reels, and landscape video.
  const shortEdge = Math.min(videoWidth, videoHeight);
  // Scale the complete pre-composed lock-up as one bitmap. The handle is
  // part of a single-line asset, so FFmpeg cannot wrap or squeeze the text.
  const watermarkWidth = even(shortEdge * sizeRelative);
  const margin = even(shortEdge * marginRelative);
  const alpha = Number(opacity.toFixed(3));
  const filterComplex = [
    `[1:v]scale=${watermarkWidth}:-1,format=rgba,colorchannelmixer=aa=${alpha}[wm]`,
    `[0:v][wm]overlay=x=${margin}:y=main_h-overlay_h-${margin}:format=auto[v]`
  ].join(';');

  return { watermarkWidth, margin, filterComplex, singleLineLockup: true, opacity: alpha };
}


export function getPostUploadCleanupTargets(sourcePath, editedPath, branding = {}) {
  // Files are removed only after the upload function resolves successfully.
  const targets = [];
  if (branding.deleteRawAfterUpload === true) targets.push(path.resolve(sourcePath));
  if (branding.deleteEditedAfterUpload === true && editedPath) targets.push(path.resolve(editedPath));
  return [...new Set(targets)];
}

export function getBrandedOutputPath(sourcePath, exists = fs.existsSync) {
  const parsed = path.parse(path.resolve(sourcePath));
  const baseName = parsed.name.toLowerCase().endsWith('-xarvionex')
    ? `${parsed.name}-final`
    : `${parsed.name}-xarvionex`;
  let outputPath = path.join(parsed.dir, `${baseName}.mp4`);
  let counter = 2;
  while (exists(outputPath)) {
    outputPath = path.join(parsed.dir, `${baseName}-${counter}.mp4`);
    counter += 1;
  }
  return outputPath;
}

async function run(command, args, timeout = 30 * 60 * 1000) {
  try {
    return await execFile(command, args, {
      timeout,
      maxBuffer: 12 * 1024 * 1024,
      windowsHide: true
    });
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error('FFmpeg tidak ditemukan. Instal FFmpeg terlebih dahulu (Termux: pkg install ffmpeg).');
    }
    const detail = String(error.stderr || error.message || '').trim();
    throw new Error(`Render watermark gagal${detail ? `: ${detail.slice(0, 1500)}` : '.'}`);
  }
}

async function probeVideo(filePath) {
  const { stdout } = await run('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration:stream=codec_type,width,height:stream_tags=rotate:stream_side_data=rotation',
    '-of', 'json',
    filePath
  ], 120000);
  let metadata;
  try {
    metadata = JSON.parse(stdout);
  } catch {
    throw new Error('Metadata video tidak dapat dibaca oleh ffprobe.');
  }
  const video = metadata.streams?.find(stream => stream.codec_type === 'video');
  const audio = metadata.streams?.some(stream => stream.codec_type === 'audio') || false;
  const duration = Number(metadata.format?.duration);
  if (!video || !Number.isFinite(duration) || duration <= 0) {
    throw new Error('File sumber tidak memiliki video atau durasi yang valid.');
  }
  const width = Number(video.width);
  const height = Number(video.height);
  const rotationValue = Number(video.side_data_list?.find(item => Number.isFinite(Number(item.rotation)))?.rotation
    ?? video.tags?.rotate ?? 0);
  const rotation = ((Math.round(rotationValue / 90) * 90) % 360 + 360) % 360;
  const swapsDimensions = rotation === 90 || rotation === 270;
  return {
    width, height,
    displayWidth: swapsDimensions ? height : width,
    displayHeight: swapsDimensions ? width : height,
    duration,
    hasAudio: audio
  };
}

export async function resolveWatermarkAssetPath(configuredPath, root) {
  if (typeof configuredPath !== 'string' || !configuredPath.trim()) {
    throw new Error('publish.branding.watermarkPath harus menunjuk ke aset lock-up yang valid.');
  }
  const projectRoot = await fs.promises.realpath(path.resolve(root));
  const candidate = path.resolve(root, configuredPath);
  const rootPrefix = `${projectRoot}${path.sep}`;
  if (!candidate.startsWith(path.resolve(root) + path.sep) && candidate !== path.resolve(root)) {
    throw new Error('Aset watermark harus berada di dalam direktori proyek.');
  }
  const stat = await fs.promises.lstat(candidate).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink()) {
    throw new Error(`Aset watermark tidak ditemukan, bukan file biasa, atau berupa symlink: ${candidate}`);
  }
  const realPath = await fs.promises.realpath(candidate);
  if (!realPath.startsWith(rootPrefix)) throw new Error('Aset watermark mengarah ke luar direktori proyek.');
  return realPath;
}

export async function renderXarvionexWatermark(sourcePath, config, root, { print = console.log } = {}) {
  const branding = config.publish?.branding || {};
  if (branding.enabled !== true) return path.resolve(sourcePath);

  const absoluteSource = path.resolve(sourcePath);
  const sourceStat = await fs.promises.stat(absoluteSource).catch(() => null);
  if (!sourceStat?.isFile()) throw new Error(`File video sumber tidak ditemukan: ${absoluteSource}`);
  if (!VIDEO_EXTENSIONS.has(path.extname(absoluteSource).toLowerCase())) {
    throw new Error('Watermark otomatis hanya mendukung file video MP4, MOV, M4V, MKV, atau WEBM.');
  }

  const watermarkPath = await resolveWatermarkAssetPath(
    branding.watermarkPath || './assets/xarvionex-lockup.png',
    root
  );

  const info = await probeVideo(absoluteSource);
  const plan = buildWatermarkRenderPlan({
    width: info.displayWidth,
    height: info.displayHeight,
    opacity: Number(branding.opacity ?? 0.5),
    sizeRelative: Number(branding.sizeRelative ?? 0.42),
    marginRelative: Number(branding.marginRelative ?? 0.035)
  });
  const outputPath = getBrandedOutputPath(absoluteSource);
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', absoluteSource,
    '-loop', '1', '-framerate', '30', '-i', watermarkPath,
    '-filter_complex', plan.filterComplex,
    '-map', '[v]',
    '-map', '0:a?',
    '-map_metadata', '0',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart'
  ];
  if (info.hasAudio) args.push('-c:a', 'aac', '-b:a', '192k');
  else args.push('-an');
  args.push('-t', String(info.duration), outputPath);

  print(`[EDIT] Mendeteksi format ${info.displayWidth}x${info.displayHeight} (${info.displayWidth === info.displayHeight ? '1:1' : info.displayHeight > info.displayWidth ? 'vertical' : 'landscape'}).`);
  print(`[EDIT] Menambahkan lock-up [logo] @xarvionex satu baris · teks tebal Inter Display Bold · kiri bawah · opacity ${Math.round(Number(branding.opacity ?? 0.5) * 100)}% · ukuran proporsional.`);
  try {
    await run('ffmpeg', args);
  } catch (error) {
    await fs.promises.rm(outputPath, { force: true }).catch(() => {});
    throw error;
  }

  const outputStat = await fs.promises.stat(outputPath).catch(() => null);
  if (!outputStat?.isFile() || outputStat.size < 1024) {
    await fs.promises.rm(outputPath, { force: true }).catch(() => {});
    throw new Error('File video hasil edit tidak terbentuk atau ukurannya tidak valid.');
  }
  const outputInfo = await probeVideo(outputPath);
  if (outputInfo.displayWidth !== info.displayWidth || outputInfo.displayHeight !== info.displayHeight) {
    await fs.promises.rm(outputPath, { force: true }).catch(() => {});
    throw new Error(`Resolusi tampilan berubah dari ${info.displayWidth}x${info.displayHeight} menjadi ${outputInfo.displayWidth}x${outputInfo.displayHeight}; file asli tetap dipertahankan.`);
  }
  if (Math.abs(outputInfo.duration - info.duration) > 1) {
    await fs.promises.rm(outputPath, { force: true }).catch(() => {});
    throw new Error(`Durasi hasil edit tidak cocok dengan sumber; file asli tetap dipertahankan.`);
  }
  print(`[OK] Video hasil edit disimpan: ${outputPath}`);
  return outputPath;
}
