/**
 * 分音色渲染 + 混音。
 * 用途：单音色 SoundFont（如中国笛/箫 CC0 采样，整个库只有一件乐器）不能当通用主音源，
 * 但可以按通道过滤 MIDI，让每件乐器用它自己的 SF2 单独渲染成 WAV，最后混合。
 *
 * 流程：MIDI → 按通道分组 → 每组生成只含该组通道的临时 MIDI → 用该组的 SF2 渲染 → mixTracks 混合。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { parseSmf, writeSmf } from './smf.js';
import { renderMidi } from './render.js';
import { writeWavFile, mixTracks, peakNormalize } from './wav.js';

/**
 * 曲笛（cn-qudi / Qudi_Raw.sf2）的强度上限：混音 gain 不得超过 0.5。
 * 曲笛采样整体响度偏大，不限的话很容易盖过其它声部；缺省也按 0.5 走。
 */
export const QUDI_MAX_GAIN = 0.5;

/** 判断一个音源路径/ id 是不是曲笛。 */
export function isQudiFont(fontPath, id) {
  if (id === 'cn-qudi') return true;
  return /qudi/i.test(path.basename(String(fontPath || '')));
}

/**
 * 按音源套用强度上限：曲笛上限 0.5（缺省 0.5、显式超过报错）；其它音源保持原值（缺省 fallback）。
 * @param {string} label 分组名（用于报错）
 * @param {string} fontPath 音源路径
 * @param {number|undefined} requested 用户显式传的 gain
 * @param {number} fallback 未传时的缺省（曲笛以外）
 */
export function applyQudiGainLimit(label, fontPath, requested, fallback, id) {
  const qudi = isQudiFont(fontPath, id);
  const gain = requested ?? (qudi ? QUDI_MAX_GAIN : fallback);
  if (qudi && gain > QUDI_MAX_GAIN + 1e-9) {
    throw new Error(`分组「${label}」的 gain=${gain} 超过曲笛强度上限 ${QUDI_MAX_GAIN}（曲笛采样响度偏大，请调到 ${QUDI_MAX_GAIN} 或以下）`);
  }
  return gain;
}

/** 按通道过滤 MIDI，写出临时文件。
 * 保留指挥轨（tempo/trackName 等 meta），只保留 channels 列表里的通道事件。
 */
export function filterMidiByChannels(midiBuf, channels, outPath, opt = {}) {
  const song = parseSmf(midiBuf);
  const chanSet = new Set(channels);
  const forceProgram = opt.forceProgram; // 单音色 SF2 用 0；undefined 表示保留原 program
  const filtered = song.tracks.map((tr) => {
    const events = tr.events
      .filter((e) => {
        // meta 事件（tempo/trackName/text/endOfTrack/sysex 等）无 channel，全部保留
        if (e.channel === undefined) return true;
        return chanSet.has(e.channel);
      })
      .map((e) => {
        // 单音色 SF2 只有 program 0，源 MIDI 的 program change 会导致选错音色/静音 → 强制重置
        if (forceProgram !== undefined && e.type === 'program') return { ...e, program: forceProgram };
        return e;
      });
    return { events };
  });
  fs.writeFileSync(outPath, writeSmf({ format: song.format, tpq: song.tpq, tracks: filtered }));
  return outPath;
}

/**
 * 多组乐器分别用各自 SF2 渲染后混合。
 * @param {string} midiPath  源 MIDI
 * @param {Array<{channels:number[], soundfontPath:string, gain?:number, pan?:number, label?:string, forceProgram?:number|null}>} groups
 *        每组：哪些通道、用哪个音源、音量/声像/标签。forceProgram=0 仅单音色 SF2 组需要（强制该组 program 为 0）；GM 组不要设，否则真实音色号被抹成钢琴。
 * @param {object} opt  { outputDir?, normalize?, tailSeconds?, keepTemp? }（无全局 forceProgram 兜底）
 * @returns {Promise<{samples, sampleRate, parts, dir, tempDir}>}
 */
export async function renderMultitrack(midiPath, groups, opt = {}) {
  if (!groups?.length) throw new Error('groups 不能为空');
  // S4: 通道校验 + 曲笛强度上限（曲笛 gain 不得超过 0.5，缺省也按 0.5）
  for (const g of groups) {
    for (const ch of (g.channels || [])) {
      if (!Number.isInteger(ch) || ch < 0 || ch > 15) {
        throw new Error(`分组「${g.label || '?'}」含非法通道 ${ch}（须 0-15 整数）`);
      }
    }
    g._gain = applyQudiGainLimit(g.label || '?', g.soundfontPath, g.gain, 1, g.soundfontId);
  }
  const midiBuf = fs.readFileSync(midiPath);
  const ownTemp = !opt.outputDir; // 自己建的临时目录用完要清理（S3）
  const dir = opt.outputDir || fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-multi-'));
  fs.mkdirSync(dir, { recursive: true });
  const parts = [];
  let idx = 0;
  try {
    for (const g of groups) {
      const label = g.label || `part-${idx}`;
      const tmpMidi = path.join(dir, `part-${idx}.mid`);
      const tmpWav = path.join(dir, `part-${idx}.wav`);
      // S1: 单音色 SF2 组才需要 forceProgram:0（每组各自配置）；GM 组不设 → 保留真实 program。
      // 硬保证：组未设 forceProgram 就永远 undefined（保留原 program）。
      // 不存在全局兜底——v2 的「全局 force:0 把 GM 音色抹成钢琴」在结构上不可复现。
      let forceProgram = g.forceProgram === null || g.forceProgram === false
        ? undefined
        : g.forceProgram;
      if (forceProgram !== undefined) {
        if (!Number.isFinite(forceProgram)) throw new Error(`分组「${label}」的 forceProgram 必须是数字`);
        forceProgram = Math.max(0, Math.min(127, Math.round(forceProgram)));
      }
      filterMidiByChannels(midiBuf, g.channels, tmpMidi, { forceProgram });
      // 渲染用固定增益（不二次衰减）；分组的 gain/pan 只作用于混音阶段
      let r;
      try {
        r = await renderMidi({ midiPath: tmpMidi, soundfontPath: g.soundfontPath, gain: 0.5, tailSeconds: opt.tailSeconds ?? 2.5 });
      } catch (e) {
        throw new Error(`分组「${label}」渲染失败（音源 ${path.basename(g.soundfontPath)}）: ${e.message}`); // S6
      }
      if (!r.samples[0].length) {
        parts.push({ label, channels: g.channels, silent: true, frames: 0 });
        idx++;
        continue;
      }
      writeWavFile(tmpWav, r.samples, r.sampleRate);
      parts.push({
        label, channels: g.channels, silent: false,
        frames: r.samples[0].length, peak: r.peak, path: tmpWav,
        gain: g._gain, pan: g.pan ?? 0,
      });
      idx++;
    }
    const active = parts.filter(p => !p.silent);
    if (!active.length) throw new Error('所有分组渲染结果均为静音');
    // S2: 不在整数域截平，由 peakNormalize 在浮点域完成唯一一次增益决策
    const mixed = mixTracks(active.map(p => ({ path: p.path, gain: p.gain ?? 1, pan: p.pan ?? 0 })), 44100, true);
    if (opt.normalize !== false) peakNormalize(mixed.samples, 0.89);
    return { samples: mixed.samples, sampleRate: mixed.sampleRate, parts, dir, tempDir: ownTemp ? dir : null };
  } finally {
    // S3: 清理自建的临时目录（用户指定 outputDir 且 keepTemp 时保留）
    if (ownTemp && !opt.keepTemp) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
}
