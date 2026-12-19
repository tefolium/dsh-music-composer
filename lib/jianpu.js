/**
 * 简谱（数字记谱）→ 结构化乐谱（tracks），供 composeSong 写 MIDI。
 *
 * 为什么要它：compose 的 tracks[].notes[] 每个音要带 ~30 个 token 的 JSON 键名，
 * 上千音符就撞单次工具调用的输出上限；同样的旋律写成简谱，一个音只要两三个字符。
 *
 * 语法（每行一个声部）：
 *   `声部名|program: 简谱`   （program 可省，默认 0）
 *   `声部名: 简谱`
 *
 * 简谱 token：
 *   1..7        唱名（1 = 调号主音，中音区；C 调时 1 = C4 = MIDI 60）
 *   0           休止
 *   #4 / b7     升/降（可叠）
 *   ' 或 ,      高/低八度（可叠：'' = 高两个八度、,, = 低两个八度）
 *   _          减时线：每条时值减半（1_ = 八分，1__ = 十六分）
 *   .          附点（1. = 1.5 拍，1.. = 1.75 拍）
 *   -          延长一拍（独立 `-` 给前一个音加 1 拍；紧跟在数字后的 `1-` 等价）
 *   [1 3 5]    和弦（整体写，后缀修饰符作用于整个和弦）
 *   |          小节线（仅作分隔提示，不校验小节时长）
 *   // 或 ;    行注释
 *
 * 时值默认四分音符（1 拍）。dur 的计算：base = 2^-减时线数，附点系数 = 2 - 0.5^附点数。
 */

const SCALE = [0, 2, 4, 5, 7, 9, 11]; // 1..7 相对主音的半音数（大调）
const KEY_SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** 调号（C/G/D/F/Bb…）→ 1 的 MIDI 音高（中音区，C4=60）。 */
export function keyToMidi(key) {
  const m = /^([A-Ga-g])([#b]?)\s*(m|min)?$/i.exec(String(key || 'C').trim());
  if (!m) throw new Error(`无法识别的调号「${key}」（用 C / G / D / F / Bb 这类）`);
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return 60 + KEY_SEMITONE[m[1].toUpperCase()] + acc;
}

/** 按空白切 token；`[...]` 和弦连同后缀修饰符合成一个 token。 */
function tokenize(body) {
  const out = [];
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '[') {
      const close = body.indexOf(']', i + 1);
      if (close < 0) throw new Error('和弦缺少右括号 ]');
      let j = close + 1;
      while (j < body.length && !/\s/.test(body[j])) j++;
      out.push(body.slice(i, j));
      i = j;
      continue;
    }
    let j = i;
    while (j < body.length && !/\s/.test(body[j]) && body[j] !== '[' && body[j] !== ']') j++;
    out.push(body.slice(i, j));
    i = j;
  }
  return out;
}

/** 解析一个音符/休止/和弦 token；返回 { pitches: number[]|null(休止), dur } 或 null（不是音）。 */
function parseSoundToken(tok, root) {
  const m = /^\[([^\]]+)\]([',_.\-]*)$/.exec(tok);
  if (m) {
    const inner = m[1].split(/[\s+]+/).filter(Boolean);
    if (!inner.length) throw new Error(`空和弦：${tok}`);
    const pitches = inner.map((p) => {
      const one = parseSoundToken(p, root);
      if (!one || one.pitches === null) throw new Error(`和弦里不能有休止/非法音：${p}`);
      if (one.dur !== 1) throw new Error(`和弦内的音不支持单独修饰时值：${p}`);
      return one.pitches[0];
    });
    return { pitches, dur: parseMods(m[2]) };
  }
  const nm = /^([#b]*)([0-7])([',_.\-]*)$/.exec(tok);
  if (!nm) return null;
  const acc = nm[1].split('').reduce((a, c) => a + (c === '#' ? 1 : c === 'b' ? -1 : 0), 0);
  const digit = Number(nm[2]);
  const mods = nm[3];
  const dur = parseMods(mods);
  if (digit === 0) return { pitches: null, dur };
  let ups = 0, downs = 0;
  for (const c of mods) { if (c === "'") ups++; else if (c === ',') downs++; }
  const pitch = root + SCALE[digit - 1] + acc + (ups - downs) * 12;
  if (pitch < 0 || pitch > 127) throw new Error(`音高越界：${tok}（MIDI ${pitch}）`);
  return { pitches: [pitch], dur };
}

/** 计算修饰符给出的时值：减时线、附点、延长线。 */
function parseMods(mods) {
  let halves = 0, dots = 0, holds = 0;
  for (const c of mods) {
    if (c === '_') halves++;
    else if (c === '.') dots++;
    else if (c === '-') holds++;
    else if (c === "'" || c === ',') { /* 八度在 parseSoundToken 里单独处理 */ }
    else throw new Error(`不认识的修饰符「${c}」`);
  }
  return Math.pow(0.5, halves) * (2 - Math.pow(0.5, dots)) + holds;
}

/** 鼓轨 token：数字直接是 MIDI 打击乐音高（36 底鼓、38 军鼓、42 闭镲…），0 = 休止。 */
function parseDrumToken(tok) {
  const m = /^\[([^\]]+)\]([',_.\-]*)$/.exec(tok);
  if (m) {
    const inner = m[1].split(/[\s+]+/).filter(Boolean);
    if (!inner.length) throw new Error(`空和弦：${tok}`);
    const pitches = inner.map((p) => {
      const one = parseDrumToken(p);
      if (!one || one.pitches === null) throw new Error(`和弦里不能有休止/非法音：${p}`);
      if (one.dur !== 1) throw new Error(`和弦内的音不支持单独修饰时值：${p}`);
      return one.pitches[0];
    });
    return { pitches, dur: parseMods(m[2]) };
  }
  const nm = /^(\d+)([',_.\-]*)$/.exec(tok);
  if (!nm) return null;
  const num = Number(nm[1]);
  const dur = parseMods(nm[2]);
  if (num === 0) return { pitches: null, dur };
  if (num < 1 || num > 127) throw new Error(`鼓的音高（MIDI note）越界：${tok}`);
  return { pitches: [num], dur };
}

/** 解析一条声部的简谱正文 → 音符数组。drum=true 时按鼓轨解释（数字=MIDI 音高）。 */
export function parseJianpuBody(body, root, drum = false) {
  const notes = [];
  let beat = 0;
  let lastEvent = null; // 上一个音的引用（供 `-` 延长）
  const tokens = tokenize(body);
  for (const tok of tokens) {
    if (tok === '|' || /^\|+$/.test(tok)) continue;
    if (tok === '-') {
      if (!lastEvent) throw new Error('简谱以 "-" 开头，没有可延长的前一个音');
      // 延长：事件本身和它下面已产出的音符都要加 1 拍，时间游标也要跟着走
      lastEvent.dur += 1;
      for (const n of lastEvent.notes || []) n.dur += 1;
      beat += 1;
      continue;
    }
    const snd = drum ? parseDrumToken(tok) : parseSoundToken(tok, root);
    if (!snd) throw new Error(`无法解析的简谱片段：「${tok}」`);
    if (snd.pitches === null) {
      // 休止
      lastEvent = { rest: true, start: beat, dur: snd.dur, notes: [] };
      beat += snd.dur;
      continue;
    }
    const event = { rest: false, start: beat, dur: snd.dur, notes: [] };
    for (const p of snd.pitches) {
      const n = { beat, dur: snd.dur, pitch: p };
      notes.push(n);
      event.notes.push(n);
    }
    lastEvent = event;
    beat += snd.dur;
  }
  return notes;
}

/**
 * 多行简谱 → tracks。
 * @param {string} text 每行 `声部名|program: 简谱` 或 `声部名: 简谱`
 * @param {{key?:string}} opt
 * @returns {{tracks:Array, warnings:string[]}}
 */
export function parseJianpuTracks(text, opt = {}) {
  const root = keyToMidi(opt.key || 'C');
  const tracks = [];
  const warnings = [];
  const lines = String(text || '').split(/\r?\n/);
  lines.forEach((rawLine, li) => {
    const line = rawLine.trim();
    if (!line) return;
    if (line.startsWith('//') || line.startsWith(';')) return;
    const colon = line.indexOf(':');
    if (colon < 0) throw new Error(`第 ${li + 1} 行缺少冒号（应为「声部名|program: 简谱」）：${line.slice(0, 40)}`);
    const head = line.slice(0, colon).trim();
    const body = line.slice(colon + 1).trim();
    let name = head;
    let program = 0;
    let isDrum = false;
    const bar = head.indexOf('|');
    if (bar >= 0) {
      name = head.slice(0, bar).trim();
      const progStr = head.slice(bar + 1).trim();
      if (progStr === '!drum' || progStr === 'drum' || progStr === '!') {
        isDrum = true;   // 鼓轨：数字按 MIDI 打击乐音高解释，自动用通道 9
      } else {
        program = Number(progStr);
        if (!Number.isInteger(program) || program < 0 || program > 127) {
          throw new Error(`第 ${li + 1} 行的 program 必须是 0-127 的整数，收到：${progStr}`);
        }
      }
    }
    if (!name) throw new Error(`第 ${li + 1} 行缺少声部名`);
    const notes = parseJianpuBody(body, root, isDrum);
    if (!notes.length) warnings.push(`声部「${name}」没有音符，已跳过`);
    else tracks.push({ name, program, is_drum: isDrum, notes });
  });
  if (!tracks.length) throw new Error('简谱里没有可用的声部（每行应为「声部名|program: 简谱」）');
  return { tracks, warnings };
}
