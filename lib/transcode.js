/**
 * WAV → FLAC / MP3 / OGG 转码。
 * 策略（用户要求）：ffmpeg 做成可选的——先探测系统里有没有，没有就按需下载，
 * 下载不到就用纯 WASM 编码器兜底，绝不因此中断出音频。
 *
 * WASM 兜底已实测可用：
 *   MP3  @breezystack/lamejs  → 25077 bytes / 1s 立体声
 *   OGG  @audio/encode-ogg    → 8254 bytes，头 OggS
 *   FLAC @audio/encode-flac   → 35430 bytes，头 fLaC
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { spawnSync } from 'node:child_process';
import { readWav } from './wav.js';

const FFMPEG_DIR = path.join(os.homedir(), '.dsh-music-composer', 'bin');
const FFMPEG_NAME = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';

function ffmpegCandidates(extraPath) {
  // 用户配置的路径优先，其次缓存目录，最后 PATH
  const list = [];
  if (extraPath) list.push(extraPath);
  list.push(path.join(FFMPEG_DIR, FFMPEG_NAME), 'ffmpeg');
  return list;
}

/** 探测可用 ffmpeg，返回路径或 null。extraPath = 配置里指定的 ffmpeg 路径 */
export function findFfmpeg(extraPath) {
  for (const c of ffmpegCandidates(extraPath)) {
    try {
      const r = spawnSync(c, ['-version'], { timeout: 8000, encoding: 'utf8' });
      if (r.status === 0 && /ffmpeg version/i.test(r.stdout || '')) return c;
    } catch { /* 不可用 */ }
  }
  return null;
}

/**
 * 按需下载 ffmpeg 静态二进制（Windows x64）。下载失败返回 null，由调用方回退 WASM。
 * 注意：默认 allowDownload=false——只有用户显式允许才联网下载；短超时（45s）避免长时间阻塞渲染。
 */
export async function ensureFfmpeg(allowDownload = false, extraPath = '') {
  const found = findFfmpeg(extraPath);
  if (found) return { path: found, downloaded: false };
  if (!allowDownload || process.platform !== 'win32' || process.arch !== 'x64') return null;
  // 从 gyan.dev essentials 构建取静态 exe（zip），解压到缓存 bin
  const url = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip';
  let tmp = null;
  try {
    // 45 秒超时：下载不到就快速回退 WASM，不让渲染挂住
    const res = await fetch(url, { signal: AbortSignal.timeout(45_000), redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    tmp = path.join(os.tmpdir(), `dsh-ffmpeg-${process.pid}-${Date.now()}.zip`);
    fs.writeFileSync(tmp, buf);
    fs.mkdirSync(FFMPEG_DIR, { recursive: true });
    // 用 PowerShell 解压并定位 bin/ffmpeg.exe（路径中的单引号已转义）
    const destExe = path.join(FFMPEG_DIR, FFMPEG_NAME);
    const ps = `Add-Type -AssemblyName System.IO.Compression.FileSystem; ` +
      `$z=[System.IO.Compression.ZipFile]::OpenRead('${tmp.replace(/'/g, "''")}'); ` +
      `$e=$z.Entries | Where-Object { $_.FullName -like '*/bin/ffmpeg.exe' } | Select-Object -First 1; ` +
      `if($e){ [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, '${destExe.replace(/'/g, "''")}', $true) }; $z.Dispose()`;
    const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { timeout: 60_000, encoding: 'utf8' });
    if (fs.existsSync(destExe) && findFfmpeg()) return { path: destExe, downloaded: true };
    return null;
  } catch { return null; }
  finally { if (tmp) { try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ } } }
}

function ffmpegConvert(ffmpeg, wavPath, outPath, fmt, signal) {
  const codec = { flac: ['-c:a', 'flac'], mp3: ['-c:a', 'libmp3lame', '-q:a', '2'], ogg: ['-c:a', 'libvorbis', '-q:a', '5'] }[fmt];
  const r = spawnSync(ffmpeg, ['-y', '-i', wavPath, ...codec, outPath], { timeout: 600_000, encoding: 'utf8' });
  if (r.status !== 0 || !fs.existsSync(outPath) || fs.statSync(outPath).size < 1000) {
    throw new Error(`ffmpeg 转码失败: ${(r.stderr || '').slice(-300)}`);
  }
  return fs.statSync(outPath).size;
}

const clampF = (v) => Math.min(1, Math.max(-1, v));

/** 纯 WASM 兜底编码：Float32 立体声 → Buffer */
async function wasmEncode(fmt, samples, sampleRate, kbps = 192) {
  if (fmt === 'mp3') {
    const m = await import('@breezystack/lamejs');
    const lamejs = m.default ?? m;
    const enc = new lamejs.Mp3Encoder(2, sampleRate, kbps);
    const to16 = (ch) => { const a = new Int16Array(ch.length); for (let i = 0; i < ch.length; i++) a[i] = (clampF(ch[i]) * 32767) | 0; return a; };
    const L = to16(samples[0]);
    const R = to16(samples.length > 1 ? samples[1] : samples[0]);
    const out = [];
    const chunk = 4608;
    for (let off = 0; off < L.length; off += chunk) {
      const d = enc.encodeBuffer(L.subarray(off, off + chunk), R.subarray(off, off + chunk));
      if (d.length) out.push(Buffer.from(d));
    }
    const tail = enc.flush();
    if (tail.length) out.push(Buffer.from(tail));
    return Buffer.concat(out);
  }
  if (fmt === 'ogg' || fmt === 'flac') {
    const name = fmt === 'ogg' ? '@audio/encode-ogg' : '@audio/encode-flac';
    const mod = await import(name);
    const opts = fmt === 'ogg' ? { quality: 5 } : { compression: 5 };
    const encoder = await mod.default({ sampleRate, ...opts });
    const out = [];
    const chunk = 4096;
    for (let off = 0; off < samples[0].length; off += chunk) {
      const part = encoder.encode([samples[0].subarray(off, off + chunk), (samples[1] ?? samples[0]).subarray(off, off + chunk)]);
      if (part?.byteLength || part?.length) out.push(Buffer.from(part));
    }
    const tail = encoder.flush();
    if (tail?.byteLength || tail?.length) out.push(Buffer.from(tail));
    if (encoder.free) encoder.free();
    return Buffer.concat(out);
  }
  throw new Error(`不支持的转码格式: ${fmt}`);
}

/**
 * 把 WAV 转成目标格式并写盘。
 * @returns { path, bytes, engine } engine = 'ffmpeg' | 'wasm'
 */
export async function transcode(wavPath, outPath, fmt, { preferFfmpeg = true, allowDownload = false, ffmpegPath = '', signal } = {}) {
  fmt = String(fmt || '').toLowerCase();
  if (!['flac', 'mp3', 'ogg'].includes(fmt)) throw new Error(`不支持的格式 ${fmt}，可选 flac / mp3 / ogg`);
  let engine = 'wasm';
  if (preferFfmpeg) {
    const ff = ffmpegPath ? (findFfmpeg(ffmpegPath) ? { path: findFfmpeg(ffmpegPath), downloaded: false } : await ensureFfmpeg(allowDownload)) : await ensureFfmpeg(allowDownload);
    if (ff) {
      try {
        const bytes = ffmpegConvert(ff.path, wavPath, outPath, fmt, signal);
        return { path: outPath, bytes, engine: 'ffmpeg' };
      } catch { /* ffmpeg 失败则落到 WASM */ }
    }
  }
  const { sampleRate, samples } = readWav(wavPath);
  const buf = await wasmEncode(fmt, samples, sampleRate);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buf);
  return { path: outPath, bytes: buf.length, engine };
}

/** ffmpeg 状态，给工具展示 */
export function ffmpegStatus(extraPath = '') {
  const p = findFfmpeg(extraPath);
  return { installed: !!p, path: p, cacheDir: FFMPEG_DIR };
}
