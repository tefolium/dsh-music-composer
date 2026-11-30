/**
 * 纯 JS 解析 SF2/SF3 的音色表（RIFF pdta/phdr chunk）。
 * 用途：不同 SoundFont 的音色号/名称不同，工具可列出「当前音源里真实的音色号」，
 * 避免模型照搬通用 GM 表写错 program 号（如 GeneralUser GS 里 Koto 是 107 而非 84）。
 */
import * as fs from 'node:fs';

export function parseSoundfontPresets(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'sfbk') {
    throw new Error(`不是有效的 SF2/SF3 文件: ${file}`);
  }
  // 找 pdta LIST
  let pdta = null;
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'LIST' && buf.toString('ascii', body, body + 4) === 'pdta') {
      pdta = { start: body + 4, end: Math.min(body + size, buf.length) };
      break;
    }
    off += 8 + size + (size % 2);
  }
  if (!pdta) throw new Error(`找不到 pdta chunk: ${file}`);
  // 找 phdr
  let phdr = null;
  off = pdta.start;
  while (off + 8 <= pdta.end) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'phdr') { phdr = { start: off + 8, size }; break; }
    off += 8 + size + (size % 2);
  }
  if (!phdr || phdr.size < 38) throw new Error(`找不到有效 phdr chunk: ${file}`);
  // S3: phdr.size 可能来自畸形文件，夹紧到 pdta 边界，避免后续 readUInt16LE 越界抛原生 RangeError
  const phdrEnd = Math.min(phdr.start + phdr.size, pdta.end, buf.length);
  if (phdrEnd < phdr.start + 38) throw new Error(`phdr chunk 越界: ${file}`);
  const count = Math.floor((phdrEnd - phdr.start) / 38) - 1; // 最后一条是 EOS
  const out = [];
  for (let i = 0; i < count; i++) {
    const p = phdr.start + i * 38;
    // SF2 规范 achPresetName[20]，此前只读 16 字节会截断 28 个音色名
    const name = buf.toString('utf8', p, p + 20).replace(/\0.*$/, '').trim();
    const program = buf.readUInt16LE(p + 20);
    const bank = buf.readUInt16LE(p + 22);
    out.push({ bank, program, name });
  }
  return out;
}

/**
 * 供工具展示：音色表摘要。bank 0 是 GM 标准区；其它 bank 是该音源的扩展区。
 * @param {string} file  .sf2/.sf3 路径
 * @param {object} opt   { bank=0, query='', limit=128 }
 */
export function listPresets(file, opt = {}) {
  const all = parseSoundfontPresets(file);
  const bank = opt.bank === undefined ? 0 : Number(opt.bank);
  const q = String(opt.query || '').toLowerCase();
  let list = all.filter(p => p.bank === bank);
  if (q) list = list.filter(p => p.name.toLowerCase().includes(q));
  // S4: limit 用有限数 + 向下取整，避免 0→128、小数、Infinity/NaN 的反直觉行为
  const limit = Number.isFinite(opt.limit) ? Math.min(256, Math.max(1, Math.floor(opt.limit))) : 128;
  const banks = [...new Set(all.map(p => p.bank))].sort((a, b) => a - b);
  return {
    file,
    banks,
    bank,
    total: list.length,
    presets: list.slice(0, limit).map(p => ({ program: p.program, name: p.name })),
  };
}
