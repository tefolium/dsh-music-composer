/**
 * 音源解析、列举与按需下载。
 * 优先级：显式 id → 缓存中已下载 → DSH_MUSIC_SOUNDFONT 环境变量 → 自动下载默认音源。
 * 用户自己的 .sf2/.sf3 放缓存目录即可被列出并选用。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { SOUND_FONTS, findFont } from './catalog.js';

export function expandHome(p) {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function cacheDir(cfgDir) {
  return expandHome(cfgDir || '~/.dsh-music-composer/soundfonts');
}

export function listFontFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isFile()) continue;
    const ext = path.extname(e.name).toLowerCase();
    if (ext !== '.sf2' && ext !== '.sf3') continue;
    const full = path.join(dir, e.name);
    try {
      // 缓存目录里的文件也校验 RIFF，避免损坏/伪造的 .sf2 被当成可用音源
      if (!looksLikeSoundfont(full)) continue;
      const st = fs.statSync(full);
      out.push({ path: full, name: e.name, size: st.size, mtimeMs: st.mtimeMs });
    } catch { /* ignore */ }
  }
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out;
}

function looksLikeSoundfont(file) {
  try {
    if (fs.statSync(file).size < 100_000) return false;
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    fs.closeSync(fd);
    return head.toString('ascii') === 'RIFF';
  } catch { return false; }
}

async function download(url, dest) {
  const res = await fetch(url, { signal: AbortSignal.timeout(600_000), redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  if (!looksLikeSoundfont(dest)) {
    fs.rmSync(dest, { force: true });
    throw new Error(`下载内容不是有效 SoundFont（RIFF 校验失败）: ${url}`);
  }
  return buf.length;
}

/** 下载指定 id 的内置音源，返回落地信息 */
export async function downloadFont(id, cfgDir) {
  const font = findFont(id);
  if (!font) throw new Error(`未知音源 id: ${id}。可用：${SOUND_FONTS.map((f) => f.id).join(', ')}`);
  const dir = cacheDir(cfgDir);
  const dest = path.join(dir, font.file);
  if (fs.existsSync(dest) && looksLikeSoundfont(dest)) {
    return { path: dest, downloaded: false, size: fs.statSync(dest).size, font };
  }
  const errors = [];
  for (const url of font.urls) {
    try {
      const size = await download(url, dest);
      return { path: dest, downloaded: true, size, font };
    } catch (e) { errors.push(String(e.message)); }
  }
  throw new Error(`下载 ${font.name} 失败：\n${font.urls.map((u, i) => `  ${i + 1}. ${errors[i] ?? '未知错误'}`).join('\n')}`);
}

/**
 * 解析渲染要用的音源路径。
 * @param noDownload 为 true 时绝不联网：未缓存的内置 id / auto 无缓存时返回 null（供只读查询工具用）。
 */
export async function resolveFont(requested, cfgDir, noDownload = false) {
  if (requested && requested !== 'auto' && !requested.startsWith('~')) {
    const font = findFont(requested);
    if (font) {
      const dir = cacheDir(cfgDir);
      const dest = path.join(dir, font.file);
      if (fs.existsSync(dest) && looksLikeSoundfont(dest)) return { path: dest, font };
      if (noDownload) return null;
      return await downloadFont(requested, cfgDir);
    }
  }
  if (requested && requested !== 'auto') {
    const p = expandHome(requested);
    const ext = path.extname(p).toLowerCase();
    if (ext !== '.sf2' && ext !== '.sf3') throw new Error(`音源文件必须是 .sf2 或 .sf3: ${path.basename(p)}`);
    if (!fs.existsSync(p)) throw new Error(`指定的音源不存在: ${path.basename(p)}`);
    if (!looksLikeSoundfont(p)) throw new Error(`指定的文件不是有效 SoundFont: ${path.basename(p)}`);
    return { path: p };
  }
  const env = process.env.DSH_MUSIC_SOUNDFONT;
  if (env && fs.existsSync(expandHome(env))) {
    const p = expandHome(env);
    if (looksLikeSoundfont(p)) return { path: p }; // S5: env 路径也校验 RIFF
  }
  const dir = cacheDir(cfgDir);
  const existing = listFontFiles(dir);
  // M1: auto 绝不能按 mtime 选——刚下载/生成的单音色 SF2 往往最新，会把只有 1 个 preset 的
  // 二胡/笛箫音源当主音源，导致所有 GM program>0 声部静音。优先挑已缓存的 GM 多音色音源。
  if (existing.length) {
    const gmFonts = SOUND_FONTS.filter(f => f.gm);
    for (const f of gmFonts) {
      const hit = existing.find(e => e.path === path.join(dir, f.file));
      if (hit) return { path: hit.path, font: f };
    }
    // 没有内置 GM 音源缓存时，用音色数判断：挑 preset 数最多的（多音色才适合当主音源）
    let best = existing[0], bestCount = 0;
    for (const e of existing) {
      try {
        const { parseSoundfontPresets } = await import('./sfinfo.js');
        const n = parseSoundfontPresets(e.path).length;
        if (n > bestCount) { bestCount = n; best = e; }
      } catch { /* 解析失败跳过 */ }
    }
    if (bestCount > 1) return { path: best.path };
    // 只剩单音色：明确报错，避免静默错乱
    throw new Error(`缓存里只有单音色音源（如 ${path.basename(best.path)}），不能当默认主音源。\n请在插件设置里把 defaultSoundfont 设为 generaluser-gs / fluid-r3（会自动下载），或用 soundfont 工具下载 GM 音源。`);
  }
  if (noDownload) return null;
  return await downloadFont('generaluser-gs', cfgDir);
}

/** 给用户看的音源清单：内置目录 + 缓存里已有的文件 */
export function describeFonts(cfgDir) {
  const dir = cacheDir(cfgDir);
  const local = listFontFiles(dir);
  const builtins = SOUND_FONTS.map((f) => {
    const p = path.join(dir, f.file);
    const present = local.some((x) => x.path === p);
    return { id: f.id, name: f.name, size: f.size, desc: f.desc, cached: present, file: f.file };
  });
  const custom = local.filter((x) => !builtins.some((b) => x.path === path.join(dir, b.file)))
    .map((x) => ({ name: x.name, size: `${(x.size / 1048576).toFixed(1)} MB`, path: x.path, cached: true, custom: true }));
  return { dir, builtins, custom };
}
