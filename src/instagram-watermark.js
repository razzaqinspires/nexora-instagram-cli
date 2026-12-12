import fs from 'node:fs';
import path from 'node:path';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.webm']);
const DEFAULT_WATERMARK_FONT_PATH = './assets/fonts/SpaceGrotesk-SemiBold.ttf';

function even(value) {
  const rounded = Math.round(Number(value));
  return Math.max(2, rounded - (rounded % 2));
}

function escapeFilterPath(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/,/g, '\\,')
    .replace(/'/g, "\\'");
}

export function chooseAdaptiveStrokeColor(luminance) {
  const value = Number(luminance);
  if (!Number.isFinite(value) || value < 0 || value > 255) return 'white';
  return value >= 140 ? 'black' : 'white';
}

export function resolveWatermarkFontConfigPath(configuredPath) {
  const value = typeof configuredPath === 'string' ? configuredPath.trim() : '';
  const legacyFont = /^(?:interdisplay-bold|inter-display-bold)\\.(?:otf|ttf)$/i;
  return !value || legacyFont.test(path.basename(value)) ? DEFAULT_WATERMARK_FONT_PATH : value;
}

export function buildWatermarkRenderPlan({
  width,
  height,
  opacity = 0.5,
  sizeRelative = 0.36,
  marginRelative = 0.035,
  fontPath = DEFAULT_WATERMARK_FONT_PATH,
  strokeOpacity = 0.5,
  strokeWidthRelative = 0.01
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
    throw new Error('branding.sizeRelative harus berada pada rentang 0.20 sampai 0.65.');
  }
  if (!Number.isFinite(marginRelative) || marginRelative < 0.005 || marginRelative > 0.2) {
    throw new Error('branding.marginRelative harus berada pada rentang 0.005 sampai 0.2.');
  }
  if (typeof fontPath !== 'string' || !fontPath.trim()) {
    throw new Error('branding.fontPath harus menunjuk ke font watermark yang valid.');
  }
  if (!Number.isFinite(strokeOpacity) || strokeOpacity < 0 || strokeOpacity > 1) {
    throw new Error('branding.strokeOpacity harus berada pada rentang 0 sampai 1.');
  }
  if (!Number.isFinite(strokeWidthRelative) || strokeWidthRelative < 0.002 || strokeWidthRelative > 0.05) {
    throw new Error('branding.strokeWidthRelative harus berada pada rentang 0.002 sampai 0.05.');
  }

  const shortEdge = Math.min(videoWidth, videoHeight);
  const watermarkWidth = even(shortEdge * sizeRelative);
  const margin = even(shortEdge * marginRelative);
  const iconSize = even(watermarkWidth * 0.22);
  const iconWidth = iconSize;
  const iconHeight = iconSize;
  const gap = even(watermarkWidth * 0.032);
  const fontSize = even(watermarkWidth * 0.11);
  const textBorderWidth = Math.max(1, even(fontSize * 0.045));
  const strokeWidth = Math.max(1, Math.round(iconSize * strokeWidthRelative));
  const alpha = Number(opacity.toFixed(3));
  const strokeAlpha = Math.round(strokeOpacity * 255);
  const strokeChannel = 255;
  const escapedFontPath = escapeFilterPath(fontPath);
  const distance = '((X-W/2)*(X-W/2)+(Y-H/2)*(Y-H/2))';
  const innerRadiusSquared = '((W/2-' + strokeWidth + ')*(W/2-' + strokeWidth + '))';
  const outerRadiusSquared = '((W/2)*(W/2))';

  const filterComplex = [
    '[1:v]crop=w=ih:h=ih:x=(iw*0.305-ih)/2:y=0,scale=' + iconSize + ':' + iconSize
      + ',format=rgba,colorchannelmixer=aa=' + alpha
      + ',geq=r=\'r(X,Y)\':g=\'g(X,Y)\':b=\'b(X,Y)\':a=\'if(lte(' + distance + ',' + innerRadiusSquared + '),alpha(X,Y),0)\'[symbol]',
    'color=c=white:s=' + iconSize + 'x' + iconSize + ':r=30:d=1,format=rgba'
      + ',geq=r=\'' + strokeChannel + '\':g=\'' + strokeChannel + '\':b=\'' + strokeChannel
      + '\':a=\'if(between(' + distance + ',' + innerRadiusSquared + ',' + outerRadiusSquared + '),' + strokeAlpha + ',0)\'[ring]',
    '[0:v][ring]overlay=x=' + margin + ':y=main_h-overlay_h-' + margin + ':format=auto[ringbase]',
    '[ringbase][symbol]overlay=x=' + margin + ':y=main_h-overlay_h-' + margin + ':format=auto[base]',
    "[base]drawtext=fontfile='" + escapedFontPath + "':text='@xarvionex':fontcolor=white@" + alpha
      + ':fontsize=' + fontSize
      + ':borderw=' + textBorderWidth
      + ':bordercolor=0x07182D@' + alpha
      + ':shadowcolor=0x000000@0.28:shadowx=1:shadowy=1'
      + ':x=' + (margin + iconSize + gap)
      + ':y=h-' + margin + '-(' + iconSize + '+text_h)/2+' + even(iconSize * 0.06)
      + ':fix_bounds=1[v]'
  ].join(';');

  return {
    watermarkWidth, iconSize, iconWidth, iconHeight, fontSize, margin,
    strokeWidth, strokeColor: 'white', strokeOpacity, filterComplex,
    textDrop: even(iconSize * 0.06), circleIcon: true, singleLineLockup: true,
    typography: 'Space Grotesk SemiBold', fontPath, opacity: alpha
  };
}

export function getPostUploadCleanupTargets(sourcePath, editedPath, branding = {}) {
  const targets = [];
  if (branding.deleteRawAfterUpload === true) targets.push(path.resolve(sourcePath));
  if (branding.deleteEditedAfterUpload === true && editedPath) targets.push(path.resolve(editedPath));
  return [...new Set(targets)];
}

export function getBrandedOutputPath(sourcePath, exists = fs.existsSync) {
  const parsed = path.parse(path.resolve(sourcePath));
  const baseName = parsed.name.toLowerCase().endsWith('-xarvionex') ? parsed.name + '-final' : parsed.name + '-xarvionex';
  let outputPath = path.join(parsed.dir, baseName + '.mp4');
  let counter = 2;
  while (exists(outputPath)) {
    outputPath = path.join(parsed.dir, baseName + '-' + counter + '.mp4');
    counter += 1;
  }
  return outputPath;
}

async function run(command, args, timeout = 30 * 60 * 1000) {
  try {
    return await execFile(command, args, { timeout, maxBuffer: 12 * 1024 * 1024, windowsHide: true });
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error('FFmpeg tidak ditemukan. Instal FFmpeg terlebih dahulu (Termux: pkg install ffmpeg).');
    }
    const detail = String(error.stderr || error.message || '').trim();
    throw new Error('Render watermark gagal' + (detail ? ': ' + detail.slice(0, 1500) : '.'));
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
  try { metadata = JSON.parse(stdout); } catch { throw new Error('Metadata video tidak dapat dibaca oleh ffprobe.'); }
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
  return { width, height, displayWidth: swapsDimensions ? height : width,
    displayHeight: swapsDimensions ? width : height, duration, hasAudio: audio };
}

async function sampleWatermarkRegionLuminance(filePath, videoInfo, margin, iconSize) {
  const x = margin;
  const y = Math.max(0, videoInfo.displayHeight - iconSize - margin);
  const timestamp = Math.min(0.5, Math.max(0, videoInfo.duration * 0.1));
  const filter = 'crop=' + iconSize + ':' + iconSize + ':' + x + ':' + y + ',scale=1:1:flags=area,format=gray';
  try {
    const result = await execFile('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-ss', String(timestamp), '-i', filePath,
      '-frames:v', '1', '-vf', filter, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1'
    ], { timeout: 120000, maxBuffer: 1024 * 1024, windowsHide: true, encoding: 'buffer' });
    if (!result.stdout || result.stdout.length < 1) return null;
    return Number(result.stdout[0]);
  } catch {
    return null;
  }
}

export async function resolveWatermarkAssetPath(configuredPath, root) {
  if (typeof configuredPath !== 'string' || !configuredPath.trim()) {
    throw new Error('Path aset watermark harus menunjuk ke file yang valid.');
  }
  const projectRoot = await fs.promises.realpath(path.resolve(root));
  const projectPath = path.resolve(root);
  const candidate = path.resolve(root, configuredPath);
  const rootPrefix = projectRoot + path.sep;
  if (!candidate.startsWith(projectPath + path.sep) && candidate !== projectPath) {
    throw new Error('Aset watermark harus berada di dalam direktori proyek.');
  }
  const stat = await fs.promises.lstat(candidate).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink()) {
    throw new Error('Aset watermark tidak ditemukan, bukan file biasa, atau berupa symlink: ' + candidate);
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
  if (!sourceStat?.isFile()) throw new Error('File video sumber tidak ditemukan: ' + absoluteSource);
  if (!VIDEO_EXTENSIONS.has(path.extname(absoluteSource).toLowerCase())) {
    throw new Error('Watermark otomatis hanya mendukung file video MP4, MOV, M4V, MKV, atau WEBM.');
  }
  const watermarkPath = await resolveWatermarkAssetPath(branding.watermarkPath || './assets/xarvionex-lockup.png', root);
  const configuredFontPath = resolveWatermarkFontConfigPath(branding.fontPath);
  const fontPath = await resolveWatermarkAssetPath(configuredFontPath, root);
  const info = await probeVideo(absoluteSource);
  const shortEdge = Math.min(info.displayWidth, info.displayHeight);
  const watermarkWidth = even(shortEdge * Number(branding.sizeRelative ?? 0.36));
  const margin = even(shortEdge * Number(branding.marginRelative ?? 0.035));
  const iconSize = even(watermarkWidth * 0.22);
  const plan = buildWatermarkRenderPlan({
    width: info.displayWidth, height: info.displayHeight,
    opacity: Number(branding.opacity ?? 0.5),
    sizeRelative: Number(branding.sizeRelative ?? 0.36),
    marginRelative: Number(branding.marginRelative ?? 0.035),
    strokeWidthRelative: Number(branding.strokeWidthRelative ?? 0.01),
    strokeOpacity: Number(branding.strokeOpacity ?? 0.5), fontPath
  });
  const outputPath = getBrandedOutputPath(absoluteSource);
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', absoluteSource,
    '-loop', '1', '-framerate', '30', '-i', watermarkPath,
    '-filter_complex', plan.filterComplex,
    '-map', '[v]', '-map', '0:a?', '-map_metadata', '0',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart'
  ];
  if (info.hasAudio) args.push('-c:a', 'aac', '-b:a', '192k');
  else args.push('-an');
  args.push('-t', String(info.duration), outputPath);
  print('[EDIT] Format ' + info.displayWidth + 'x' + info.displayHeight + ' (' +
    (info.displayWidth === info.displayHeight ? '1:1' : info.displayHeight > info.displayWidth ? 'vertical' : 'landscape') + ').');
  print('[EDIT] XARVIONEX circle mark + @xarvionex · font Space Grotesk SemiBold (' +
    path.relative(root, fontPath) + ') · text turun ' + plan.textDrop + 'px · stroke putih 1% / ' +
    Math.round(plan.strokeOpacity * 100) + '% opacity · watermark opacity ' +
    Math.round(Number(branding.opacity ?? 0.5) * 100) + '%.');
  try { await run('ffmpeg', args); } catch (error) {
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
    throw new Error('Resolusi tampilan berubah dari ' + info.displayWidth + 'x' + info.displayHeight +
      ' menjadi ' + outputInfo.displayWidth + 'x' + outputInfo.displayHeight + '; file asli tetap dipertahankan.');
  }
  if (Math.abs(outputInfo.duration - info.duration) > 1) {
    await fs.promises.rm(outputPath, { force: true }).catch(() => {});
    throw new Error('Durasi hasil edit tidak cocok dengan sumber; file asli tetap dipertahankan.');
  }
  print('[OK] Video hasil edit disimpan: ' + outputPath);
  return outputPath;
}
