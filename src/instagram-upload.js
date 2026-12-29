import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import { getPythonSessionPath, runPythonInstagram } from './python-instagram-provider.js';
import { formatBytes } from './instagram-utils.js';
import { DEFAULT_DAILY_PUBLISH_LIMIT, reserveDailyPublishingAttempt } from './instagram-publishing-quota.js';

const execFile = promisify(execFileCallback);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.webm']);

function resolveFromRoot(root, value) {
  return path.isAbsolute(value) ? value : path.resolve(root, value);
}

function isVideoFile(filePath) {
  return VIDEO_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

async function inspectRegularFile(filePath, label) {
  let stat;
  try {
    stat = await fs.promises.lstat(filePath);
  } catch {
    throw new Error(`${label} tidak ditemukan: ${filePath}`);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`${label} harus berupa file reguler, bukan symbolic link atau direktori.`);
  }
  return stat;
}

async function runTool(command, args, timeout = 180000) {
  try {
    return await execFile(command, args, {
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true
    });
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(`${command} tidak ditemukan. Instal FFmpeg (termasuk ffprobe) terlebih dahulu.`);
    }
    const detail = String(error.stderr || error.message || '').trim();
    throw new Error(`${command} gagal${detail ? `: ${detail.slice(0, 1200)}` : '.'}`);
  }
}

async function probeVideo(filePath) {
  const { stdout } = await runTool('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration,format_name:stream=codec_type,codec_name,width,height',
    '-of', 'json',
    filePath
  ]);

  let data;
  try {
    data = JSON.parse(stdout);
  } catch {
    throw new Error('Metadata video tidak dapat dibaca oleh ffprobe.');
  }

  const videoStream = data.streams?.find(stream => stream.codec_type === 'video');
  const audioStream = data.streams?.find(stream => stream.codec_type === 'audio');
  const duration = Number(data.format?.duration);
  if (!videoStream || !Number.isFinite(duration) || duration <= 0) {
    throw new Error('File tidak memiliki stream video atau durasi yang valid.');
  }

  return {
    duration,
    width: Number(videoStream.width || 0),
    height: Number(videoStream.height || 0),
    videoCodec: videoStream.codec_name || '',
    audioCodec: audioStream?.codec_name || '',
    formatName: data.format?.format_name || ''
  };
}

function isUploadCompatible(info) {
  const mp4Container = info.formatName.split(',').some(name => ['mov', 'mp4', 'm4a', '3gp', '3g2', 'mj2'].includes(name));
  const audioOkay = !info.audioCodec || info.audioCodec === 'aac';
  return mp4Container && info.videoCodec === 'h264' && audioOkay;
}

async function convertToInstagramMp4(source, destination, info) {
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', source,
    '-map', '0:v:0',
    '-map', '0:a?',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '22',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart'
  ];
  if (info.audioCodec) args.push('-c:a', 'aac', '-b:a', '128k');
  else args.push('-an');
  args.push(destination);
  await runTool('ffmpeg', args, 20 * 60 * 1000);
}

async function createCover(videoPath, destination, duration, frameSecond) {
  const at = Math.min(Math.max(0, Number(frameSecond) || 0), Math.max(0, duration - 0.1));
  await runTool('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-ss', String(at),
    '-i', videoPath,
    '-frames:v', '1',
    '-vf', 'scale=1080:-2',
    '-q:v', '2',
    destination
  ], 120000);
  const stat = await fs.promises.stat(destination);
  if (stat.size < 1000) throw new Error('Gagal membuat cover JPEG dari video.');
}

async function ensureJpeg(filePath) {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const header = Buffer.alloc(3);
    await handle.read(header, 0, 3, 0);
    if (header[0] !== 0xff || header[1] !== 0xd8 || header[2] !== 0xff) {
      throw new Error('Cover image harus berupa JPEG.');
    }
  } finally {
    await handle.close();
  }
}

export async function uploadInstagramVideo(filePath, config, root, { caption = '', coverPath = '', print = console.log } = {}) {
  if (config.publish?.enabled !== true) {
    throw new Error('Publikasi video dinonaktifkan. Ubah publish.enabled=true di config/config.json.');
  }
  if (config.session?.enabled !== true || config.session?.autoRestore !== true) {
    throw new Error('Session Instagram tidak aktif. Aktifkan session dan lakukan login terlebih dahulu.');
  }

  const absolutePath = path.resolve(filePath);
  const stat = await inspectRegularFile(absolutePath, 'File video');
  if (!isVideoFile(absolutePath)) throw new Error('Format file bukan video yang didukung. Gunakan MP4, MOV, M4V, MKV, atau WEBM.');

  const maxBytes = Number(config.publish.maxFileSizeMB || 250) * 1024 * 1024;
  if (stat.size > maxBytes) throw new Error(`File video ${formatBytes(stat.size)} melebihi batas ${config.publish.maxFileSizeMB} MB.`);

  const pythonSessionPath = getPythonSessionPath(root);
  if (!fs.existsSync(pythonSessionPath)) {
    throw new Error('Python CAA session belum ada. Jalankan: node src/cli.js auth login');
  }

  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'nexora-ig-publish-'));
  let uploadVideoPath = absolutePath;
  let generatedCoverPath = '';
  let publishRequestStarted = false;

  try {
    print(`[UPLOAD] Memeriksa video: ${path.basename(absolutePath)} (${formatBytes(stat.size)})`);
    let info = await probeVideo(absolutePath);

    if (!isUploadCompatible(info)) {
      if (config.publish.autoConvertMp4 !== true) {
        throw new Error('Video harus MP4/H.264 dengan audio AAC (atau tanpa audio). Aktifkan publish.autoConvertMp4 untuk konversi otomatis.');
      }
      print('[UPLOAD] Format belum kompatibel. Mengonversi ke MP4/H.264...');
      uploadVideoPath = path.join(tempDir, 'instagram-ready.mp4');
      await convertToInstagramMp4(absolutePath, uploadVideoPath, info);
      info = await probeVideo(uploadVideoPath);
      if (!isUploadCompatible(info)) throw new Error('Hasil konversi belum memenuhi format upload Instagram.');
    }

    const uploadStat = await fs.promises.stat(uploadVideoPath);
    if (uploadStat.size > maxBytes) {
      throw new Error(`Video setelah konversi (${formatBytes(uploadStat.size)}) melebihi batas ${config.publish.maxFileSizeMB} MB.`);
    }

    let finalCoverPath;
    if (coverPath) {
      finalCoverPath = path.resolve(coverPath);
      const coverStat = await inspectRegularFile(finalCoverPath, 'Cover image');
      if (coverStat.size > 15 * 1024 * 1024) throw new Error('Ukuran cover JPEG melebihi batas 15 MB.');
      await ensureJpeg(finalCoverPath);
    } else if (config.publish.coverImagePath) {
      finalCoverPath = resolveFromRoot(root, config.publish.coverImagePath);
      const coverStat = await inspectRegularFile(finalCoverPath, 'Cover dari config');
      if (coverStat.size > 15 * 1024 * 1024) throw new Error('Ukuran cover JPEG melebihi batas 15 MB.');
      await ensureJpeg(finalCoverPath);
    } else {
      finalCoverPath = path.join(tempDir, 'cover.jpg');
      generatedCoverPath = finalCoverPath;
      await createCover(uploadVideoPath, finalCoverPath, info.duration, config.publish.coverFrameSecond);
    }

    const mediaType = config.publish.mediaType || 'feed';
    const finalCaption = String(caption || config.publish.defaultCaption || '');
    print(`[UPLOAD] Provider: instagrapi CAA · mode: ${mediaType}`);
    print(`[UPLOAD] Durasi: ${info.duration.toFixed(1)} detik · Resolusi: ${info.width}x${info.height}`);
    const quota = reserveDailyPublishingAttempt({
      root,
      timeZone: config.scheduler?.timeZone || 'Asia/Jakarta',
      limit: config.scheduler?.dailyPublishLimit ?? DEFAULT_DAILY_PUBLISH_LIMIT,
      source: 'instagram-upload'
    });
    print(`[DAILY QUOTA] ${quota.used}/${quota.limit} publikasi digunakan untuk ${quota.dateKey} (${quota.timeZone}); sisa ${quota.remaining}.`);
    print('[UPLOAD] Mengirim video ke Instagram. Jangan mengulang jika status publikasi belum dipastikan.');

    const result = await runPythonInstagram('upload', [
      '--file', uploadVideoPath,
      '--caption', finalCaption,
      '--thumbnail', finalCoverPath,
      '--media-type', mediaType,
      '--max-size-mb', String(config.publish.maxFileSizeMB || 250)
    ], {
      root,
      timeoutMs: config.publish.uploadTimeoutMs || 900_000,
      operation: 'Instagram video publication'
    });

    const permalink = result.permalink || '';
    print(`[OK] Video berhasil dipublikasikan sebagai @${result.username || 'akun aktif'}.`);
    if (permalink) print(`[OK] URL: ${permalink}`);
    return { result, permalink, account: result.username || '' };
  } catch (error) {
    const message = String(error?.message || error);
    publishRequestStarted = error?.publishRequestStarted === true;
    const wrapped = /checkpoint|challenge|required|login_required|feedback_required|Please wait/i.test(message)
      ? new Error(`Instagram menolak atau meminta verifikasi untuk proses upload. Selesaikan verifikasi melalui aplikasi resmi; CLI tidak melewati checkpoint. Detail: ${message}`, { cause: error })
      : publishRequestStarted
        ? new Error(`Status publikasi perlu diverifikasi di profil Instagram sebelum mencoba ulang. Detail: ${message}`, { cause: error })
        : new Error(message, { cause: error });
    wrapped.publishRequestStarted = publishRequestStarted;
    if (error?.statusCode) wrapped.statusCode = error.statusCode;
    if (error?.code) wrapped.code = error.code;
    throw wrapped;
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    // No generated cover or converted video is left in the source download directory.
    void generatedCoverPath;
  }
}

export function isInstagramUploadVideo(filePath) {
  return isVideoFile(filePath);
}
