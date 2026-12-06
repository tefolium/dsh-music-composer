/**
 * 把 tracks 转成 MusicXML（partwise），交给 Verovio 排版。
 *
 * 版权说明：本文件是本插件自写代码（GPL-3.0-or-later）。
 * MusicXML 格式规范由 W3C Music Notation Community Group 维护（公开规范）。
 */

const FIFTHS = {
  C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7,
  F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7,
};
const STEPS = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'];
const ALTER = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];

/** MIDI 音高 → MusicXML pitch 元素 */
function pitchXml(midi) {
  const v = Math.max(0, Math.min(127, Math.round(midi)));
  const pc = v % 12;
  const octave = Math.floor(v / 12) - 1;
  const alter = ALTER[pc];
  return `<pitch><step>${STEPS[pc]}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch>`;
}

// 一个 <type> 只能表达"整/二分/四分/八分/十六分/三十二分 × 0~2 个附点"这 18 个值。
// 1.25、2.25、3.75 这类时值写不成单个音符，必须拆成相邻符值再用 tie 连起来；
// 否则 <duration> 与 <type> 对不上，谱面数不出拍子（B1）。
const BASES = [[4, 'whole'], [2, 'half'], [1, 'quarter'], [0.5, 'eighth'], [0.25, '16th'], [0.125, '32nd']];
const STANDARD = [];
for (const [base, type] of BASES) {
  let beats = base;
  for (let dots = 0; dots <= 2; dots++) {
    if (dots > 0) beats += base / Math.pow(2, dots);
    STANDARD.push({ beats, type, dots });
  }
}
STANDARD.sort((a, b) => b.beats - a.beats);

/** 时值量化网格：1/8 拍（与 0.25 拍起点网格相容，保留三十二分音符）。 */
const QGRID = 0.125;

export function quantizeBeats(dur) {
  const v = Number(dur);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.round(v / QGRID) * QGRID;
}

/**
 * 拍组（beat grouping）：给定拍号，返回**小节内必须切开的拍组边界**（相对小节起点，
 * 单位＝四分音符，不含 0 与 bpb）。
 *
 * 返回 null ＝ 不约束：2/4、3/4、4/4 这类以四分音符为单位的简单拍，现有贪心分解
 * 写出来本来就合规，必须保持**逐字节不变**（硬回归线）。
 * 返回数组 ＝ 这些位置是拍组边界，一个符值不得跨过它们。
 *
 * 规则：
 *  - 复拍子（分母 ≥ 8 且分子是 3 的倍数：6/8、9/8、12/8、6/16…）→ 每 3 个分母单位一组，
 *    即 6/8 每 1.5 拍、12/8 每 1.5 拍。3/8 只有一组，返回 null（附点四分填满小节是对的）。
 *  - 不规则拍子（5/4、7/8…）→ 查表取默认分组（作者意图本来就没有唯一解，见表）。
 *  - 其余（4/4、3/4、2/4、4/2、3/2…）→ null。
 */
const IRREGULAR_GROUPS = {
  // 分子: [每组几个分母单位]（总和必须等于分子）
  '6/4': [3, 3],
  '5/4': [3, 2], '5/8': [3, 2], '5/16': [3, 2], '5/2': [3, 2],
  '7/8': [2, 2, 3], '7/4': [2, 2, 3], '7/16': [2, 2, 3], '7/2': [2, 2, 3],
  '8/8': [3, 3, 2], '10/8': [3, 3, 2, 2], '11/8': [3, 3, 3, 2], '13/8': [3, 3, 3, 2, 2],
};

export function meterGroups(tsNum, tsDen) {
  // 非法分母不猜（否则 6/64 这类会按 den=4 算出超出 bpb 的切点）；上层本来就会回落成 4/4。
  if (![1, 2, 4, 8, 16, 32].includes(tsDen)) return null;
  const num = Number.isFinite(tsNum) && tsNum > 0 ? Math.round(tsNum) : 4;
  const den = tsDen;
  const unit = 4 / den;                    // 拍号单位音符 = 几个四分音符
  let sizes = null;
  if (den >= 8 && num % 3 === 0 && num > 3) {
    // 复拍子：每组 3 个分母单位（6/8 → 1.5、12/8 → 1.5、6/16 → 0.75）
    sizes = new Array(num / 3).fill(3);
  } else if (IRREGULAR_GROUPS[`${num}/${den}`]) {
    sizes = IRREGULAR_GROUPS[`${num}/${den}`];
  }
  if (!sizes || sizes.length < 2) return null;
  const out = [];
  let acc = 0;
  for (let i = 0; i < sizes.length - 1; i++) {
    acc += sizes[i] * unit;
    out.push(Math.round(acc / QGRID) * QGRID);   // 对齐量化网格，避免二分噪声
  }
  return out.length ? out : null;
}

// ── 拍号分段表 ────────────────────────────────────────────────
// 一个标量 bpb 表达不了「中途换拍号」：拍号一变，小节线的位置也跟着变，
// 所以 bpb 不是常量而是「小节下标 → 长度」的函数。这里把它建成一张小节表。
const TS_DENS = [1, 2, 4, 8, 16, 32];
const EPS_T = 1e-9;

/** 单个拍号事件归一化；非法返回 null（调用方计数上报，不静默丢）。bpb 可被显式覆盖（beatsPerBar）。 */
function normTsEvent(ev) {
  const num = ev && Number.isFinite(ev.numerator) && ev.numerator > 0 ? Math.round(ev.numerator) : 0;
  const den = ev && TS_DENS.includes(ev.denominator) ? ev.denominator : 0;
  if (!num || !den) return null;
  const bpb = ev && Number.isFinite(ev.bpb) && ev.bpb > 0 ? ev.bpb : (num * 4) / den;
  return { num, den, bpb };
}

/**
 * 拍号事件 → 小节表。
 * @param {Array<{beat,numerator,denominator}>} events beat 与 tracks[].notes[].beat 同一坐标系
 * @param {number} horizon 至少要覆盖到的拍位（右开）
 * @param {{snapToBar?:boolean}} opt snapToBar 缺省 true（换拍号点对齐到当前拍号的下一小节线）
 */
export function buildBarTable(events, horizon, opt = {}) {
  const snap = opt.snapToBar !== false;
  const def = { num: 4, den: 4, bpb: 4 };
  const list = [];
  let bad = 0;
  for (const ev of Array.isArray(events) ? events : []) {
    const t = normTsEvent(ev);
    if (!t) { bad++; continue; }
    list.push({ beat: Math.max(0, Number(ev.beat) || 0), ...t });
  }
  list.sort((a, b) => a.beat - b.beat);
  let sig = def;
  // 起始拍号：beat=0 的事件；否则若全曲只有 1 个事件，沿用 0.9.8 的旧行为（不分位置，全曲用它），
  // 这样单拍号 MIDI 的输出逐字节不变。
  const at0 = list.find((e) => e.beat <= EPS_T);
  if (at0) { sig = at0; list.splice(list.indexOf(at0), 1); }
  else if (list.length === 1) { sig = list[0]; list.length = 0; }
  // 1) 段表：段起点 = 换拍号生效的拍位
  const segs = [{ start: 0, num: sig.num, den: sig.den, bpb: sig.bpb, midBar: false }];
  let snapped = 0, snappedBeats = 0, midBarCount = 0;
  for (const e of list) {
    const cur = segs[segs.length - 1];
    // 去重比的是**当前段**的拍号，不是初始拍号：
    // 比初始拍号会把「A → B → 回到 A」里最后的 A 吞掉（整段后半错成 B）。
    if (e.num === cur.num && e.den === cur.den) continue;      // 多轨/同 tick 重复声明
    if (e.beat <= cur.start + EPS_T) continue;                // 早于当前段起点：已经生效，忽略
    let beat = e.beat;
    let midBar = false;
    if (snap) {
      // 对齐到「当前拍号」下的小节线：至少推到下一小节
      const k = Math.max(1, Math.ceil((beat - cur.start) / cur.bpb - EPS_T));
      beat = cur.start + k * cur.bpb;
      if (beat > e.beat + EPS_T) { snapped++; snappedBeats += beat - e.beat; }
    } else {
      // 完整模式：换拍号点原样保留。若它不在小节线上，前一小节要被截短，
      // 两者之间的那条小节线在谱面上用 <bar-style>none</bar-style> 隐藏（那本来就不是小节线）。
      // 先吸到 1/8 拍网格：bars[].len 是实数，若留 5.9 这种值，partBars 吸到 0.125 后
      // 会写出与小节表不符的碎符值（R2）。
      beat = Math.round(beat / QGRID) * QGRID;
      const pos = (beat - cur.start) / cur.bpb;
      midBar = Math.abs(pos - Math.round(pos)) > 1e-6;
      if (midBar) midBarCount++;
    }
    segs.push({ start: beat, num: e.num, den: e.den, bpb: e.bpb, midBar });
  }
  // 2) 段 → 小节（完整模式下段起点可以落在小节中间，那一小节就变短）
  const bars = [];
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg.midBar && bars.length) {
      // 只有「真的被截短」的前一小节才标（len < 该段 bpb）；「延长到换拍点」是满的，不该标。
      const prev = bars[bars.length - 1];
      const prevBpb = (prev.num * 4) / prev.den;
      if (prev.len < prevBpb - EPS_T) {
        prev.implicit = true;
        prev.hideRightBarline = true;
      }
    }
    const segEnd = i + 1 < segs.length ? segs[i + 1].start : Infinity;
    let b = seg.start;
    while (b < Math.min(segEnd, horizon) - EPS_T) {
      const stop = Math.min(b + seg.bpb, segEnd);
      bars.push({ start: b, len: stop - b, num: seg.num, den: seg.den });
      b = stop;
    }
  }
  if (!bars.length) bars.push({ start: 0, len: def.bpb, num: def.num, den: def.den });
  // 最后一小节不能标 implicit / hideRightBarline：它后面再没有小节，
  // 隐藏右小节线会让整份谱结尾没有终止线（R1）。
  if (bars.length) {
    const last = bars[bars.length - 1];
    delete last.implicit;
    delete last.hideRightBarline;
  }
  // 3) 查询。音符顺序任意，用二分而不是线性游标。
  const barOf = (beat) => {
    let lo = 0, hi = bars.length - 1;
    if (beat <= bars[0].start + EPS_T) return 0;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (bars[mid].start <= beat + EPS_T) lo = mid; else hi = mid - 1;
    }
    return lo;
  };
  return {
    bars,
    barOf,
    barStart: (i) => bars[i].start,
    barLen: (i) => bars[i].len,
    ts: (i) => ({ num: bars[i].num, den: bars[i].den }),
    snapped, snappedBeats, bad, shortened: midBarCount,
  };
}

/** 把绝对拍位的 timeSignatures 平移到乐章起点（乐章切片后 tracks 的 beat 已经 -from）。 */
export function rebaseTimeSignatures(events, from, to) {
  const out = [];
  let carry = null;
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || typeof ev !== 'object') continue;
    const beat = Number(ev.beat) || 0;
    if (beat <= from) {
      // 只有合法事件才能当 carry-in（否则非法事件会顶掉更早的合法拍号）；
      // 非法事件仍要传下去，让 buildBarTable 计入 bad，不能静默吞掉。
      if (normTsEvent(ev)) carry = ev;
      else out.push({ ...ev, beat: 0 });
    } else if (!Number.isFinite(to) || beat < to) {
      out.push({ ...ev, beat: beat - from });
    }
  }
  // 乐章起点之前的最后一次拍号必须带进来，否则乐章开头会掉回 4/4。
  // 注意非法事件也要原样传下去：bad 计数在 buildBarTable 里统一做，这里吞掉就漏报了。
  if (carry) out.unshift({ ...carry, beat: 0 });
  return out;
}

/**
 * 把时长拆成可写符值序列（降序，和 = 量化后的时长）。
 * maxBeats 默认 4：4/4 里一个音符不能超过全音符；超出的部分会拆成多个全音符，
 * 由调用方用 tie 连起来（否则会写出 6/7 拍的"附点全音符"，谱面放不下）。
 *
 * ctx（可选）＝ 拍组上下文 `{ at, breaks }`：
 *   at     本段在小节内的起点（相对小节线，单位＝四分音符）
 *   breaks meterGroups() 给出的拍组边界（同样的相对坐标）
 * 给了 ctx 就**先按拍组边界把时长切段**，每段内部仍用原来的贪心。
 * 段间由调用方用 tie 续（和弦切片循环本来就是这样：只取 [0] 再重进）。
 * ctx 为 null 时行为与 0.9.8 完全一致（4/4 逐字节不变就靠这一条）。
 */
export function decomposeBeats(dur, maxBeats = 4, ctx = null) {
  const cap = Number.isFinite(maxBeats) && maxBeats > 0 ? maxBeats : 4;
  const rem = quantizeBeats(dur);
  if (rem <= 0) return [];
  // 切点换算成「相对本音起点」的位置，只留严格落在 (0, rem) 之间的
  const rels = [];
  if (ctx && Array.isArray(ctx.breaks) && ctx.breaks.length) {
    const at = Number.isFinite(ctx.at) ? ctx.at : 0;
    for (const b of ctx.breaks) {
      const rel = quantizeBeats(b - at);
      if (rel > 1e-9 && rel < rem - 1e-9) rels.push(rel);
    }
    rels.sort((a, b) => a - b);
  }
  // 段长序列（没有切点时就是 [rem]，与旧路径逐字节一致）
  const segs = [];
  let pos = 0;
  for (const r of rels) { if (r > pos + 1e-9) { segs.push(r - pos); pos = r; } }
  segs.push(rem - pos);
  const out = [];
  for (const seg of segs) {
    let r = seg;
    while (r > 1e-9) {
      const piece = STANDARD.find((s) => s.beats <= r + 1e-9 && s.beats <= cap + 1e-9);
      if (!piece) { out.push({ beats: QGRID, type: '32nd', dots: 0 }); r -= QGRID; continue; }
      out.push({ ...piece });
      r -= piece.beats;
    }
  }
  return out;
}

// 谱号候选：谱表内可写的音域（MIDI 音高）。常规谱号（G/F）最多容忍 2 根加线；
// 超过才考虑 C 谱号，并在所有候选里取加线最少的一个（同分按 G > F > C3 > C4）。
const CLEF_CANDIDATES = [
  { sign: 'G', line: 2, lo: 64, hi: 77, c: false },
  { sign: 'F', line: 4, lo: 43, hi: 57, c: false },
  { sign: 'C', line: 3, lo: 53, hi: 67, c: true },
  { sign: 'C', line: 4, lo: 50, hi: 64, c: true },
];
// 半音 → 全音阶步（与 pitchXml 的升号拼写一致）；加线每 2 个音级一根。
const PC2STEP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const dia = (p) => {
  const q = Math.round(p);
  return Math.floor(q / 12) * 7 + PC2STEP[((q % 12) + 12) % 12];
};

/** 某个谱号下，这组音高最多需要几根上加线 + 几根下加线。 */
function ledgerCost(clef, ps) {
  const dlo = dia(clef.lo);
  const dhi = dia(clef.hi);
  let below = 0, above = 0;
  for (const p of ps) {
    const d = dia(p);
    if (d < dlo) below = Math.max(below, Math.floor((dlo - d) / 2));
    if (d > dhi) above = Math.max(above, Math.floor((d - dhi) / 2));
  }
  return below + above;
}

/**
 * 按**音域**选谱号，而不是按平均音高（A7）。
 * 笙 48-71 平均 59，旧算法给高音谱号，C3 要 4 根下加线、压进下一行；
 * 按"加线根数"算，中音谱号只需 1 下 1 上。
 * 常规谱号能压到 2 根以内就不换 C 谱号（圆号 60-66 仍用高音谱号）；
 * 超过 2 根时在四个候选里取加线最少的（长号 52-58 会正确落到低音谱号）。
 */
export function chooseClef(pitches) {
  const ps = (pitches || []).filter((v) => Number.isFinite(v));
  if (!ps.length) return { sign: 'G', line: 2 };
  const CAP = 2;
  let bestRegular = null;
  for (const c of CLEF_CANDIDATES) {
    if (c.c) continue;
    const cost = ledgerCost(c, ps);
    if (!bestRegular || cost < bestRegular.cost) bestRegular = { c, cost };
  }
  if (bestRegular.cost <= CAP) return { sign: bestRegular.c.sign, line: bestRegular.c.line };
  let best = bestRegular;
  for (const c of CLEF_CANDIDATES) {
    const cost = ledgerCost(c, ps);
    if (cost < best.cost) best = { c, cost };
  }
  return { sign: best.c.sign, line: best.c.line };
}

/**
 * 生成 MusicXML 字符串。
 * @param {object} opt
 * @param {string} opt.title
 * @param {Array}  opt.tracks   [{name, program, is_drum, notes:[{beat,dur,pitch}]}]
 * @param {Array}  opt.movements [{title, fromBeat, toBeat}]（可选）
 * @param {number} opt.bpm
 * @param {string} opt.key      调号（C/G/D/F/Bb...）
 * @param {number} opt.beatsPerBar
 * @param {number} opt.divisions 每拍的 divisions（缺省 480）
 */
export function tracksToMusicXML(opt) {
  // 拍号：numerator/denominator 是 MusicXML 的 <beats>/<beat-type>；
  // 内部 bpb 统一是「每小节多少个四分音符」（tracks 的 beat 单位是四分音符，
  // 与 MIDI tpq 一致），所以 6/8 → 6 × 4/8 = 3 个四分音符。
  const tsNum = Number.isFinite(opt.numerator) && opt.numerator > 0 ? Math.round(opt.numerator) : 4;
  const tsDen = [1, 2, 4, 8, 16, 32].includes(opt.denominator) ? opt.denominator : 4;
  const bpb0 = opt.beatsPerBar || (tsNum * 4) / tsDen;
  // 拍号事件列表（与 notes[].beat 同一坐标系）。没有列表 = 单一拍号，行为与 0.9.8 一致。
  const tsEvents = (Array.isArray(opt.timeSignatures) && opt.timeSignatures.length)
    ? opt.timeSignatures
    // 缺省单拍号：<time> 用 numerator/denominator，小节长度用 beatsPerBar（两者可以不同，与 0.9.8 一致）
    : [{ beat: 0, numerator: tsNum, denominator: tsDen, bpb: bpb0 }];
  const tsStat = { bad: 0, snapped: 0, snappedBeats: 0, shortened: 0 };
  // 量级护栏：见下面 horizon 检查处的说明
  const MAX_HORIZON_BEATS = 1e5;
  const MAX_BARS = 50000;
  // 非法事件按「全局事件」计一次，不能每个乐章都报一遍
  const badTsGlobal = (Array.isArray(tsEvents) ? tsEvents : []).filter((e) => !normTsEvent(e)).length;
  const div = opt.divisions || 480;
  const bpm = opt.bpm || 100;
  const key = opt.key || 'C';
  const fifths = FIFTHS[key] ?? 0;
  // 空轨也保留（D2/M2）：乐章切片会把「本乐章没发声的声部」切成 notes=[]，
  // 以前按 notes.length 过滤会把整行谱表删掉，导致总谱编制逐乐章变化。
  // 现在空轨照常输出整小节休止，声部编制恒定。
  const tracks = (opt.tracks || [])
    .filter((t) => t && typeof t === 'object')
    .map((t) => (Array.isArray(t.notes) ? t : { ...t, notes: [] }));
  if (!tracks.length) throw new Error('没有可写谱的声部');

  const movements = (opt.movements && opt.movements.length)
    ? opt.movements
    : [{ title: '', fromBeat: 0, toBeat: Infinity, startBar: 0 }];

  // 每个乐章：起点小节、小节表（拍号分段后小节长度不再恒定）
  const mvPlan = [];
  let barCursor = 0;
  for (const mv of movements) {
    // 第一遍只求「要覆盖到哪个拍位」，与拍号无关——拍号决定的是这个拍位落在第几小节。
    let horizon = 0;
    for (const tr of tracks) {
      for (const n of tr.notes) {
        const b = n.beat ?? 0;
        if (b < mv.fromBeat || b >= mv.toBeat) continue;
        // 小节数按「结束拍」算，不能只看起点：跨小节长音的延续也必须有小节承载
        let end = b + quantizeBeats(Math.max(0, Number(n.dur) || 0));
        if (Number.isFinite(mv.toBeat) && end > mv.toBeat) end = mv.toBeat;
        // 起点会被量化到 0.25 网格；若它被吸到下一小节（见 partBars 里的顺延），
        // 那一小节也得存在，否则这个音在乐章的最后一小节末尾会被整段丢掉。
        const start = Math.round((b - mv.fromBeat) / 0.25) * 0.25;
        const needBeat = Math.max(end - mv.fromBeat, start + QGRID);
        if (needBeat > horizon) horizon = needBeat;
      }
    }
    if (!(horizon > 0)) continue;
    // 量级上限：beat 传到 1e7 这类值会按 horizon 线性建小节（≈88B/小节），
    // 2.5M 小节就 220MB，V8 直接 abort（try/catch 抓不住，杀宿主进程）。
    // 1e5 拍 ≈ 27 小时 4/4，远超任何真实乐谱，先在这里挡住。
    if (horizon > MAX_HORIZON_BEATS) {
      throw new Error(`演奏长度 ${horizon.toFixed(0)} 拍超过上限 ${MAX_HORIZON_BEATS}：音符的 beat/dur 量级异常（检查是否传了 1e7 这类值）`);
    }
    const table = buildBarTable(
      rebaseTimeSignatures(tsEvents, mv.fromBeat, mv.toBeat), horizon,
      { snapToBar: opt.snapToBar !== false });
    if (table.bars.length > MAX_BARS) {
      throw new Error(`乐章小节数 ${table.bars.length} 超过上限 ${MAX_BARS}：音符的 beat/dur 量级异常`);
    }
    tsStat.snapped += table.snapped;
    tsStat.snappedBeats += table.snappedBeats;
    tsStat.shortened += table.shortened || 0;
    mvPlan.push({ ...mv, startBar: barCursor, bars: table.bars.length, table });
    barCursor += table.bars.length;
  }
  if (!mvPlan.length) throw new Error('没有可写谱的小节');
  // 拍号相关的提示一次性汇总（不按声部重复）
  if (Array.isArray(opt.warnings)) {
    if (badTsGlobal) {
      opt.warnings.push(`拍号：${badTsGlobal} 处拍号事件不合法（分子必须 >0、分母必须是 1/2/4/8/16/32），已忽略`);
    }
    if (tsStat.snapped) {
      opt.warnings.push(`拍号：${tsStat.snapped} 处换拍号不在小节线上，已对齐到下一小节线（共偏移 ${tsStat.snappedBeats.toFixed(2)} 拍）`);
    }
    if (tsStat.shortened) {
      opt.warnings.push(`拍号：${tsStat.shortened} 处换拍号不在小节线上，已按精确模式截短前一小节（该小节不计号，小节号会后移）。`);
    }
  }

  const totalBars = barCursor;
  // 时值小于 1/16 拍、量化后为 0 而被丢掉的音数（按声部）；不静默，最后进 warnings。
  const dropStat = tracks.map(() => 0);

  // 每个声部：全局小节数组（每小节 → 音符段列表）
  // 跨小节的长音在这里就拆成多段，段间用 tie 首尾相连；
  // 打击乐不拆分（unpitched 不做连音），仍由小节内的取长逻辑截断。
  const partBars = tracks.map((tr, pi) => {
    const bars = Array.from({ length: totalBars }, () => []);
    // 同一个音的跨小节分段共享 chainId：排版阶段取消某段 start 时，
    // 要能精确找到它下一小节的 stop 一并取消，而不是按音高误伤别的连线。
    let chainSeq = 0;
    for (const n of tr.notes) {
      const b = n.beat ?? 0;
      const chainId = chainSeq++;
      const mv = mvPlan.find((m) => b >= m.fromBeat && b < m.toBeat);
      if (!mv) continue;
      const relBar = mv.table.barOf(b - mv.fromBeat);
      const idx = mv.startBar + relBar;
      if (idx < 0 || idx >= totalBars) continue;
      // 小节内坐标 = 拍位 - 本小节起点。不能再写 relBar*bpb：小节长度不再是常量。
      const atRaw = (b - mv.fromBeat) - mv.table.barStart(relBar);
      // 全局小节下标 → 乐章内下标；越界夹住，避免乐章边界外读到别的小节长度
      const lenOf = (gi) => mv.table.barLen(Math.max(0, Math.min(gi - mv.startBar, mv.bars - 1)));
      // 段起点先吸到 0.25 网格再算 spanAvail：否则 3.7 这类起点会按 3.7 算段长，
      // 排版阶段吸附成 3.75 后判成"被后起音截短"，把合法的跨小节 tie 取消（A-2）。
      const at = Math.round(atRaw / 0.25) * 0.25;
      let limit = Math.max(0, Number(n.dur) || 0);
      if (!Number.isFinite(limit)) limit = 0;
      // 不越过乐章边界，否则会侵占下一乐章的小节
      if (Number.isFinite(mv.toBeat)) limit = Math.min(limit, Math.max(0, mv.toBeat - b));
      // 时值量化到 1/8 拍：谱面只写标准符值，4.000001 这类量化噪声
      // 不再留给排版阶段（否则会在下一小节戳一个 1 division 的幻影音）。
      let remaining = quantizeBeats(limit);
      // 只有真正越界（量化后比可用时值多出半个网格以上）才向下取整；
      // 3.9999999 这类浮点噪声要按 4 拍算，否则会拆出 1/8 拍的假尾巴。
      // 阈值必须是半个网格（QGRID/2），不是固定 1e-2：dur=0.45 量化到 0.5 比 0.375 更接近原值，
      // 用 1e-2 会把它截成「附点十六分 + 三十二分休止」的碎片（0.45−0.375=0.075 > 0.0625）。
      if (remaining > limit + QGRID / 2) remaining = Math.max(0, Math.floor(limit / QGRID + 1e-9) * QGRID);
      if (remaining <= 0) { if (limit > 0) dropStat[pi]++; continue; }
      if (tr.is_drum) {
        // 鼓不做跨小节拆分（unpitched 不连音），但仍要和旋律轨走同一套「顺延」救援：
        // 小节内的量化会把起点吸到 0.25 网格，若被吸到小节线（或越过），排版阶段那句
        // `if (at >= curBar.len - 1e-9) continue;` 会把整颗鼓丢掉。这里先判定再落位——
        // 顺延到下一小节开头，不丢音、时值不减。
        // 目标小节由 mvPlan 的 snappedBar 逻辑提前备好（见上面的注释），所以不会越界；
        // 越界判断仍保留，防止乐章/轨切片异常时写出不存在的下标。
        let di = idx;
        let dat = at;
        if (Math.round(dat / 0.25) * 0.25 >= lenOf(di) - 1e-9) { di++; dat = 0; }
        if (di >= 0 && di < totalBars) {
          bars[di].push({ at: dat, dur: remaining, pitch: n.pitch, tieStart: false, tieStop: false, chainId, src: n });
        }
        continue;
      }
      let barIdx = idx;
      let segAt = at;
      let tieStop = false;
      while (remaining > 1e-6 && barIdx >= 0 && barIdx < totalBars) {
        const spanAvail = lenOf(barIdx) - segAt;
        // 小节内的起点会被量化到 0.25 网格；若这段的起点会被吸到小节线（或越过），
        // 排版阶段会把它整段丢掉，但下一段仍带 tieStop → 孤立 stop（且时值被吃掉）。
        // 所以这里先判定：整段顺延到下一小节开头重排——不丢音符、不丢 tie 状态、长度不减。
        if (Math.round(segAt / 0.25) * 0.25 >= lenOf(barIdx) - 1e-9) {
          barIdx++;
          segAt = 0;
          tieStop = false;
          continue;
        }
        if (spanAvail <= 1e-6) { barIdx++; segAt = 0; continue; }
        const tieStart = remaining > spanAvail + 1e-9;
        const segLen = tieStart ? spanAvail : remaining;
        bars[barIdx].push({ at: segAt, dur: segLen, pitch: n.pitch, tieStart, tieStop, chainId, src: n });
        remaining -= segLen;
        tieStop = tieStart;
        barIdx++;
        segAt = 0;
      }
    }
    return bars;
  });

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ── 声部分配（真多声部，不再压平）──────────────────────────────
  // 同起点的音合和弦（同一 voice）；不同起点但区间重叠的才分到不同 voice。
  // 分配以 **源音符**为单位、用全局拍位（不是 partBars 的小节内坐标）：
  // partBars 跨小节会把段起点重置，用分段坐标会让同一个音的各段落进不同 lane，
  // tie 的 start/stop 分处两个 voice 而配不上（B1）。
  // MusicXML 的 <voice> 没有数量上限（xs:string），Verovio 实测 12/16 个 voice 也正常排版；
  // 6 是产品取舍：覆盖常见的多声部/踏板叠音，又不至于让单谱表挤成一团。真撞上限请拆轨，别加 voice。
  const MAX_VOICES = 6;
  const voiceOf = tracks.map((tr) => {
    const map = new Map();          // 源音符 -> lane 下标
    if (tr.is_drum) return map;
    const byStart = new Map();
    for (const n of tr.notes) {
      if (!n || typeof n !== 'object') continue;
      const mv = mvPlan.find((m) => (n.beat ?? 0) >= m.fromBeat && (n.beat ?? 0) < m.toBeat);
      if (!mv) continue;
      const start = Math.round((n.beat ?? 0) * 4) / 4;
      let dur = quantizeBeats(Math.max(0, Number(n.dur) || 0));
      if (Number.isFinite(mv.toBeat)) dur = Math.min(dur, Math.max(0, mv.toBeat - start));
      if (dur <= 0) continue;
      const g = byStart.get(start);
      if (g) { g.end = Math.max(g.end, start + dur); g.ids.push(n); }
      else byStart.set(start, { end: start + dur, ids: [n] });
    }
    const ends = [];
    let overflow = 0;
    for (const start of [...byStart.keys()].sort((a, b) => a - b)) {
      const g = byStart.get(start);
      let v = ends.findIndex((e) => e <= start + 1e-9);
      if (v < 0) {
        if (ends.length >= MAX_VOICES) { overflow++; v = 0; } else { ends.push(0); v = ends.length - 1; }
      }
      ends[v] = Math.max(ends[v], g.end);
      for (const n of g.ids) map.set(n, v);
    }
    map.overflow = overflow;
    return map;
  });
  // 该声部是否用到了多声部：**全曲**扫一遍再定，不能逐小节累积——
  // 否则前一个小节只有 lane 0（不写 <voice>）、后一个小节有 lane 1（写 <voice>1），
  // 同一个 lane 在不同小节的标签不一致，tie 配对按标签就断了。
  const voiceStat = tracks.map((tr, pi) => {
    if (tr.is_drum || !voiceOf[pi].size) return { max: 1, overflow: 0 };
    const lanesSeen = new Set(voiceOf[pi].values());
    return { max: lanesSeen.size, overflow: voiceOf[pi].overflow || 0 };
  });

  // 同轨复调压平 / 被取消的错位连音弧：不静默，最后汇总进 opt.warnings
  const warnStat = tracks.map(() => ({ tieCut: 0, flattened: 0, orphan: 0 }));
  const partsXml = [];
  tracks.forEach((tr, pi) => {
    const pid = `P${pi + 1}`;
    const bars = partBars[pi];
    const measures = [];
    // 被取消的 start 会让下一小节那段 stop 成为孤立 stop；按 chainId 精确记下，下一段一并去掉。
    const dropStop = new Set();
    // 兜底：按音高维护"当前开着的 tie"。任何 stop 找不到 start、或同一音高出现第二个
    // start，都在写 XML 之前剔掉——宁可少一条弧，也不留下孤立 stop / 空 <g class="tie">。
    const openTies = new Set();
    // 该声部音域，决定谱号。
    // 优先用轨道上的 allPitches（切片方提供：该声部**原轨**的全部音高），
    // 这样某乐章该声部没发声时谱号也不会掉到缺省值；没有该字段（或为空）时退回 notes。
    const allP = Array.isArray(tr.allPitches) ? tr.allPitches.filter((v) => Number.isFinite(v)) : null;
    const pitches = (allP && allP.length) ? allP : tr.notes.map((n) => n.pitch).filter((v) => Number.isFinite(v));
    const clef = tr.is_drum ? { sign: 'percussion', line: 2 } : chooseClef(pitches);
    let barNo = 0;
    let lastTs = { num: 0, den: 0 };   // 上一次写进谱面的拍号（只在变化时重写 <time>）
    for (const mv of mvPlan) {
      for (let mi = 0; mi < mv.bars; mi++) {
        const idx = mv.startBar + mi;
        barNo++;
        // 本小节的实际长度与拍号（换拍号后不再等于全曲常量）
        const curBar = mv.table.bars[mi];
        // 拍组切点按**本小节**的拍号算（中途换拍号后各小节可能不同）；
        // 4/4、3/4、2/4 返回 null，走与 0.9.8 完全相同的分解路径（逐字节不变）。
        const meterBreaks = meterGroups(curBar.num, curBar.den);
        const beatCtx = (at) => (meterBreaks
          ? { at: Math.round(at / QGRID) * QGRID, breaks: meterBreaks }
          : null);
        const notes = bars[idx].slice().sort((a, b) => a.at - b.at);
        const out = [];
        const stat = warnStat[pi];
        // 同一个 chainId 的段可能因为起点排序落进同一个 voice 的相邻组；
        // openTies 必须按 **lane+pitch** 兜底：多声部后同音高可以在不同 voice 各有一条链，
        // 只按音高配对会把 lane1 的 start 配给 lane2 的 stop（跨 voice 悬空 → 空 tie 组）。
        // key 用 lane 下标而不是写进 XML 的 voice 号：单声部不写 <voice>（voiceNo=0），
        // 用 voice 号会让同一 lane 的 key 前后不一致。
        const emitNote = (pitch, piece, opt = {}) => {
          const key = `${opt.lane ?? 0}:${pitch}`;
          let tieStop = !!opt.tieStop;
          let tieStart = !!opt.tieStart;
          if (tieStop) {
            if (!openTies.has(key)) { tieStop = false; stat.orphan++; }
            else openTies.delete(key);
          }
          if (tieStart) {
            if (openTies.has(key)) { tieStart = false; stat.orphan++; }
            else openTies.add(key);
          }
          out.push(noteXml(pitch, piece, div, false, { ...opt, tieStop, tieStart }));
        };
        // 量化：把起点吸附到网格，**同一起点的多个音合成和弦**（后续音加 <chord/>）
        const grid = 0.25;
        const allGroups = [];
        for (const n of notes) {
          const at = Math.round(n.at / grid) * grid;
          if (at >= curBar.len - 1e-9) continue;
          let g = allGroups.length ? allGroups[allGroups.length - 1] : null;
          if (!g || Math.abs(g.at - at) > 1e-6) {
            g = { at, items: [] };
            allGroups.push(g);
          }
          g.items.push(n);
        }
        // 按 voice 分桶。**一个 group 里的 item 可能属于不同 voice**（跨小节延续下来的段
        // 和本小节新起的音会落在同一个 at），所以要按 item 拆开，不能整组塞进最小 lane——
        // 那会让上一小节在 v2 的段在本小节掉进 v1，tie 的 start/stop 分处两个 voice 而丢弧（B1）。
        const voiceMap = voiceOf[pi];
        const lanes = new Map();
        for (const g of allGroups) {
          const byVoice = new Map();
          for (const it of g.items) {
            const v = voiceMap.has(it.src) ? voiceMap.get(it.src) : 0;
            if (!byVoice.has(v)) byVoice.set(v, []);
            byVoice.get(v).push(it);
          }
          for (const [v, items] of byVoice) {
            if (!lanes.has(v)) lanes.set(v, []);
            lanes.get(v).push({ at: g.at, items });
          }
        }
        const laneIds = [...lanes.keys()].sort((a, b) => a - b);
        // 整个声部是否用到了多声部：只有真多声部才写 <voice>，单声部保持 0.9.7 的输出形态。
        const multiVoicePart = voiceStat[pi].max > 1;
        laneIds.forEach((lane, li) => {
          // voice 号用**全局分配的 lane**，不能按本小节出现顺序重排：
          // 重排会让同一个音跨小节换 voice，tie 配不上（B1）。
          const voiceNo = multiVoicePart ? lane + 1 : 0;
          // voice 1 朝上、其余朝下：总谱里多声部小节靠符干方向区分。
          const stem = multiVoicePart ? (lane === 0 ? 'up' : 'down') : '';
          if (li > 0) {
            // 回到小节开头再排下一个声部
            out.push(`<backup><duration>${Math.round(curBar.len * div)}</duration></backup>`);
          }
          let cursor = 0;
          const groups = lanes.get(lane);
          for (let i = 0; i < groups.length; i++) {
            const g = groups[i];
            const nextAt = i + 1 < groups.length ? groups[i + 1].at : curBar.len;
            const span = Math.min(nextAt - g.at, curBar.len - g.at);
            if (g.at > cursor + 1e-6) {
              // 主声部照常写休止；副声部的空档用 forward（不画休止），
              // 否则整小节休止会和同小节另一声部的音符叠在一起，看着像多了一行。
              if (lane === 0) emitRests(out, g.at - cursor, div, voiceNo, beatCtx(cursor));
              else out.push(forwardXml(g.at - cursor, div, voiceNo));
              cursor = g.at;
            }
            if (span <= 1e-6) continue;
            // 打击乐同拍多音只留一个，不做和弦（不同鼓音在有些 MIDI 里共用同一 pitch）。
            let items = tr.is_drum ? g.items.slice(0, 1) : g.items;
            // A-1：先按每条 item 自己的 chainId 结算上一小节留下的 dropStop，再合并同音高。
            // 合并只保留一个 chainId；先合并会把另一条链的合法 stop 误清掉，留下悬空 start。
            for (const it of items) {
              if (it.tieStop && dropStop.has(it.chainId)) {
                it.tieStop = false;
                dropStop.delete(it.chainId);
              }
            }
            // 同一和弦里同一音高只能留一个音：重复音高在单声部里没有意义，而且会让 Verovio
            // 把 tie 配到和弦内的另一个同音上，报 "start does not occur temporally before end"，
            // 丢弧、还留下空的 <g class="tie">。合并规则：时值取长，tie 标记取并集
            // （同一音高的两段本就是同一个音的延续，stop/start 会由 noteXml 排成 [stop, start]）。
            if (!tr.is_drum && items.length > 1) {
              const byPitch = new Map();
              for (const it of items) {
                const prev = byPitch.get(it.pitch);
                if (!prev) {
                  byPitch.set(it.pitch, { pitch: it.pitch, dur: it.dur, tieStart: it.tieStart, tieStop: it.tieStop, chainId: it.chainId });
                } else {
                  if ((it.dur || 0) > (prev.dur || 0)) prev.dur = it.dur;
                  prev.tieStart = !!(prev.tieStart || it.tieStart);
                  prev.tieStop = !!(prev.tieStop || it.tieStop);
                }
              }
              items = [...byPitch.values()];
            }
            // 每个音在本小节实际能占的时长：截到本 voice 的下一个起点，再量化到 1/8 拍。
            // 谱面只写标准符值，剩余时值由 decomposeBeats 拆成相邻符值 + tie。
            const voices = items.map((it) => {
              const raw = Math.min(span, it.dur > 1e-6 ? it.dur : span);
              let beats = quantizeBeats(raw);
              if (beats > span + 1e-9) beats = Math.max(QGRID, Math.floor(span / QGRID + 1e-9) * QGRID);
              if (beats <= 1e-9) beats = QGRID;
              return {
                pitch: it.pitch, remain: beats, tieStop: it.tieStop, tieStart: it.tieStart,
                chainId: it.chainId, cut: raw < it.dur - 1e-6,
              };
            });
            // 仍然被截短（只可能是 MAX_VOICES 溢出后同 voice 挤了两条链）：
            // 取消 start，并让下一段的 stop 也取消。起点不在小节线附近，拉出去只会横穿别的音符。
            for (const v of voices) {
              if (!v.cut) continue;
              if (v.tieStart) {
                v.tieStart = false;
                stat.tieCut++;
                dropStop.add(v.chainId);
              } else {
                stat.flattened++;
              }
            }
            if (tr.is_drum) {
              // 鼓不做连音：只取一个能写出来的符值，剩下的时间用休止补。
              const v = voices[0];
              const piece = decomposeBeats(v.remain)[0];
              out.push(noteXml(v.pitch, piece, div, true, { voice: voiceNo }));
              cursor += piece.beats;
              continue;
            }
            // 和弦按「共同能持续的时长」切片：每片所有声部同时值，片间同音高用 tie 续；
            // 先结束的音退出后续片。这样任意时长都能写成可表达的符值，且不和弦错位。
            let slice = 0;
            while (voices.some((v) => v.remain > 1e-6)) {
              const alive = voices.filter((v) => v.remain > 1e-6);
              const piece = decomposeBeats(Math.min(...alive.map((v) => v.remain)), 4, beatCtx(cursor))[0];
              alive.forEach((v, k) => {
                const more = v.remain - piece.beats > 1e-6;
                emitNote(v.pitch, piece, {
                  chord: k > 0,
                  voice: voiceNo,
                  lane,
                  stem,
                  tieStart: more || (!more && v.tieStart),
                  tieStop: slice > 0 || (slice === 0 && v.tieStop),
                });
                v.remain -= piece.beats;
              });
              cursor += piece.beats;
              slice++;
            }
          }
          if (cursor < curBar.len - 1e-6) {
            if (lane === 0) emitRests(out, curBar.len - cursor, div, voiceNo, beatCtx(cursor));
            else out.push(forwardXml(curBar.len - cursor, div, voiceNo));
          }
        });
        // 整小节没有任何 lane（本小节该声部没有音）：补一整小节休止。
        // 空轨/静音段必须写满 1920 division，否则是零内容的 <measure></measure>（B2）。
        if (!laneIds.length) {
          // 复拍子/不规则拍的整小节休止用 measure rest：默认贪心会把 12/8 的 4.5 拍拆成
          // whole+half（跨拍组），6/8 的 3 拍拆成附点二分。4/4、3/4、2/4 保持原样，
          // 六茶记的 444 个整小节休止因此逐字节不变。
          const vno = multiVoicePart ? 1 : 0;
          if (meterBreaks) out.push(measureRestXml(curBar.len, div, vno));
          else emitRests(out, curBar.len, div, vno);
        }

        const attrs = [];
        if (barNo === 1) {
          attrs.push(`<divisions>${div}</divisions>`);
          attrs.push(`<key><fifths>${fifths}</fifths></key>`);
        }
        // <time> 从「只有第 1 小节写一次」改成「拍号变了的每一小节都写」。
        // 换拍号点已经对齐到小节线（最小可用），所以只在小节开头出现，不需要中途 attributes。
        if (barNo === 1 || curBar.num !== lastTs.num || curBar.den !== lastTs.den) {
          attrs.push(`<time><beats>${curBar.num}</beats><beat-type>${curBar.den}</beat-type></time>`);
          lastTs = { num: curBar.num, den: curBar.den };
        }
        if (barNo === 1) {
          attrs.push(`<clef><sign>${clef.sign}</sign><line>${clef.line}</line></clef>`);
        }
        // 乐章开头强制分页 + 乐章标题
        const pageBreak = mi === 0 && mvPlan.indexOf(mv) > 0 ? '<print new-page="yes"/>' : '';
        // 乐章标题只在第一个声部标注一次（总谱惯例），否则每行都挂一条
        const mvHead = (mi === 0 && mv.title && pi === 0)
          ? `<direction placement="above"><direction-type><words font-weight="bold" font-size="15">${esc(mv.title)}</words></direction-type></direction>`
          : '';
        const attrXml = attrs.length ? `<attributes>${attrs.join('')}</attributes>` : '';
        // 速度单独作为 direction 更标准
        const tempoDir = (barNo === 1 && pi === 0)
          ? `<direction placement="above"><direction-type><words font-size="12">M.M. = ${bpm}</words></direction-type><sound tempo="${bpm}"/></direction>`
          : '';
        // 完整模式：被截短的小节不是真的小节——隐式编号 + 隐藏右小节线（Verovio 认得 bar-style none）
        const hideBar = curBar.hideRightBarline
          ? '<barline location="right"><bar-style>none</bar-style></barline>' : '';
        const impAttr = curBar.implicit ? ' implicit="yes"' : '';
        // 连桁：Verovio 不自动分束，按拍组显式补 <beam>；opt.beam === false 可关（逃生阀）。
        // 鼓轨不连桁（没有 stem，且鼓的击点靠间距表达节奏）。
        let bodyXml = out.join('');
        if (opt.beam !== false && !tr.is_drum) {
          bodyXml = addBeamsToMeasure(bodyXml, beamGroups(curBar.num, curBar.den), div);
        }
        measures.push(`<measure number="${barNo}"${impAttr}>${pageBreak}${attrXml}${mvHead}${tempoDir}${bodyXml}${hideBar}</measure>`);
      }
    }
    const st = warnStat[pi];
    const vs = voiceStat[pi];
    if (voiceOf[pi] && voiceOf[pi].overflow) vs.overflow = voiceOf[pi].overflow;
    if (Array.isArray(opt.warnings) && (st.tieCut || st.flattened || st.orphan || dropStat[pi] || vs.max > 1 || vs.overflow)) {
      const bits = [];
      if (vs.max > 1) bits.push(`本声部按多声部排版，最多 ${vs.max} 个 voice`);
      if (vs.overflow) bits.push(`${vs.overflow} 处重叠超出 ${MAX_VOICES} 个 voice 上限，已压平`);
      if (st.flattened) bits.push(`同小节复调压平 ${st.flattened} 处`);
      if (st.tieCut) bits.push(`取消错位连音弧 ${st.tieCut} 条`);
      if (st.orphan) bits.push(`清理未配对 tie 标记 ${st.orphan} 处`);
      if (dropStat[pi]) bits.push(`${dropStat[pi]} 个音的时值小于 1/16 拍，已忽略`);
      opt.warnings.push(`声部「${tr.name || `声部 ${pi + 1}`}」：${bits.join('，')}`);
    }
    partsXml.push(`<part id="${pid}">${measures.join('')}</part>`);
  });

  const partList = tracks.map((tr, i) =>
    `<score-part id="P${i + 1}"><part-name>${esc(tr.name || `声部 ${i + 1}`)}</part-name></score-part>`).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
<work><work-title>${esc(opt.title || '未命名')}</work-title></work>
<part-list>${partList}</part-list>
${partsXml.join('')}
</score-partwise>`;
}

/**
 * 一个 <note> 元素。
 * piece.beats/type/dots 必须来自 decomposeBeats()：一个 <type> 只能写标准符值，
 * 与 <duration> 一一对应（B1）。
 * opt.chord    和弦后续音（加 <chord/>，不推进时间轴）
 * opt.tieStart 连音起点 / opt.tieStop 连音终点（<tie> 供播放器，<tied> 供排版）
 * opt.voice    声部号（多声部小节里必须给，1 起）
 * opt.stem     符干方向（多声部小节里 1 声部朝上、其余朝下）
 * 子元素顺序按 MusicXML DTD：chord, pitch, duration, tie*, voice, type, dot*, stem, notations
 */
function noteXml(pitch, piece, div, isDrum, opt = {}) {
  const dur = Math.max(1, Math.round(piece.beats * div));
  const dotXml = piece.dots ? '<dot/>'.repeat(piece.dots) : '';
  const voiceXml = opt.voice ? `<voice>${opt.voice}</voice>` : '';
  const stemXml = opt.stem ? `<stem>${opt.stem}</stem>` : '';
  if (isDrum) {
    return `<note><unpitched><display-step>B</display-step><display-octave>4</display-octave></unpitched>` +
      `<duration>${dur}</duration>${voiceXml}<type>${piece.type}</type>${dotXml}</note>`;
  }
  const chordXml = opt.chord ? '<chord/>' : '';
  const tieOut = [];
  const tieNotation = [];
  // 顺序必须是 stop 在前、start 在后（D1）：
  // Verovio 按 <notations><tied> 的出现顺序建立连音关系（<tie> 只影响播放），
  // 若同一 note 上 start 排在 stop 前，它会把本音的 stop 配给本音的 start，形成自连，
  // 渲染时丢弧并刷 "identical values in @startid and @endid" 警告。
  // 两个数组必须同时换序，只换 <tie> 无效。
  if (opt.tieStop) { tieOut.push('<tie type="stop"/>'); tieNotation.push('<tied type="stop"/>'); }
  if (opt.tieStart) { tieOut.push('<tie type="start"/>'); tieNotation.push('<tied type="start"/>'); }
  const notationsXml = tieNotation.length ? `<notations>${tieNotation.join('')}</notations>` : '';
  return `<note>${chordXml}${pitchXml(pitch)}<duration>${dur}</duration>${tieOut.join('')}${voiceXml}` +
    `<type>${piece.type}</type>${dotXml}${stemXml}${notationsXml}</note>`;
}

/** 休止按标准符值拆开写（休止不能连音，只能相邻写成多个休止）。 */
function emitRests(out, durBeats, div, voice, ctx = null) {
  for (const piece of decomposeBeats(durBeats, 4, ctx)) out.push(restXml(piece, div, voice));
}

/** 整小节休止：MusicXML 的 measure rest，不需要 type，也不会跨拍组。 */
function measureRestXml(beats, div, voice) {
  const dur = Math.max(1, Math.round(beats * div));
  const voiceXml = voice ? `<voice>${voice}</voice>` : '';
  return `<note><rest measure="yes"/><duration>${dur}</duration>${voiceXml}</note>`;
}

function restXml(piece, div, voice) {
  const dur = Math.max(1, Math.round(piece.beats * div));
  const dotXml = piece.dots ? '<dot/>'.repeat(piece.dots) : '';
  const voiceXml = voice ? `<voice>${voice}</voice>` : '';
  return `<note><rest/><duration>${dur}</duration>${voiceXml}<type>${piece.type}</type>${dotXml}</note>`;
}

/** 副声部的空档：不画休止，只把时间轴推过去。 */
function forwardXml(durBeats, div, voice) {
  const dur = Math.max(1, Math.round(durBeats * div));
  return `<forward><duration>${dur}</duration><voice>${voice}</voice></forward>`;
}

// ── 连桁（beam）────────────────────────────────────────────────
// Verovio 6.4.1 不会自动分束（`autoBeam` 是 Unsupported 选项），必须显式写 `<beam>`。
// 分组规则：同 voice（lane）、XML 里相邻且时间连续、整音落在同一拍组、组内 ≥2 音、
// 不跨小节、休止断开、级别相同（八分/十六分/三十二分不同级不混连）。
// 和弦只能给不带 `<chord/>` 的那个音写（给后续音写会被 Verovio 拒绝）。

/** 可连桁的符值 → beam 级别（1=八分、2=十六分、3=三十二分）。 */
const BEAM_LEVELS = { eighth: 1, '16th': 2, '32nd': 3 };

/**
 * 拍组边界（含 0 与 bpb），用于连桁分组。
 * 简单拍每拍一组（4/4、3/4、2/4）；复拍子每 1.5 拍；不规则查表；3/8 整小节一组。
 */
export function beamGroups(tsNum, tsDen) {
  const num = Number.isFinite(tsNum) && tsNum > 0 ? Math.round(tsNum) : 4;
  const den = [1, 2, 4, 8, 16, 32].includes(tsDen) ? tsDen : 4;
  const bpb = (num * 4) / den;
  const unit = 4 / den;                       // 拍号单位音符 = 几个四分音符
  const push = (arr, v) => {
    const q = Math.round(v / QGRID) * QGRID;
    if (q > 1e-9 && q < bpb - 1e-9) arr.push(q);
  };
  let inner = [];
  if (den >= 8 && num % 3 === 0 && num > 3) {
    // 复拍子：每组 3 个分母单位（6/8 → 1.5、6/16 → 0.75、12/16 → 0.75）
    for (let b = 3 * unit; b < bpb - 1e-9; b += 3 * unit) push(inner, b);
  } else if (IRREGULAR_GROUPS[`${num}/${den}`]) {
    // 不规则拍：查表（5/4、5/8、5/16、7/8、7/16、6/4、8/8…），单位同样是分母单位
    const sizes = IRREGULAR_GROUPS[`${num}/${den}`];
    let acc = 0;
    for (let i = 0; i < sizes.length - 1; i++) {
      acc += sizes[i] * unit;
      push(inner, acc);
    }
  } else if (num === 3 && den === 8) {
    inner = [];                                                  // 整小节一组
  } else if (den === 2) {
    // 2/2、3/2、4/2：以二分音符为单位，每 2 拍一组
    for (let b = 2; b < bpb - 1e-9; b += 2) push(inner, b);
  } else {
    // 简单拍（4/4、3/4、2/4、含 16 分母的简单拍）：每拍一组
    for (let b = 1; b < bpb - 1e-9; b += 1) push(inner, b);
  }
  return [0, ...inner, bpb];
}

/** 落在哪个拍组（下标）。 */
function groupIndex(boundaries, beat) {
  for (let i = 0; i < boundaries.length - 1; i++) {
    if (beat >= boundaries[i] - 1e-9 && beat < boundaries[i + 1] - 1e-9) return i;
  }
  return boundaries.length;   // 落在末尾以外（异常输入），当成独立组
}

/**
 * 给一个小节的 body XML 加 `<beam>`。
 * 先按 `<note>` / `<forward>` 扫一遍，按 voice 各自维护时间游标（`<backup>` 之外不需要额外处理，
 * 因为每个 voice 的游标是独立的），再按拍组切 run，最后把 `<beam>` 插到 `<stem>` 之后。
 */
function addBeamsToMeasure(body, boundaries, div) {
  const tokens = [];
  const re = /<(note|forward)>([\s\S]*?)<\/\1>/g;
  let m;
  while ((m = re.exec(body))) {
    tokens.push({ kind: m[1], start: m.index, end: m.index + m[0].length, xml: m[0], inner: m[2] });
  }
  if (!tokens.length) return body;

  const cursor = new Map();
  const notes = [];
  for (const t of tokens) {
    const voice = (t.inner.match(/<voice>(\d+)<\/voice>/) || [])[1] || '0';
    const d = t.inner.match(/<duration>(\d+)<\/duration>/);
    const dur = d ? Number(d[1]) / div : 0;
    if (t.kind === 'forward') { cursor.set(voice, (cursor.get(voice) || 0) + dur); continue; }
    const at = cursor.get(voice) || 0;
    const chord = t.inner.includes('<chord/>');
    const rest = t.inner.includes('<rest');
    const type = (t.inner.match(/<type>(\w+)<\/type>/) || [])[1] || '';
    if (!chord) cursor.set(voice, at + dur);
    notes.push({
      ...t, voice, dur, at, chord, rest, type,
      level: BEAM_LEVELS[type] || 0,
      eligible: !rest && !chord && (BEAM_LEVELS[type] || 0) > 0,
    });
  }
  if (notes.length < 2) return body;

  // 按 voice 收集可连音的音，切 run（连续 + 同拍组 + 同级别）
  const runs = [];
  const byVoice = new Map();
  for (let i = 0; i < notes.length; i++) {
    if (!notes[i].eligible) continue;
    const key = notes[i].voice;
    if (!byVoice.has(key)) byVoice.set(key, []);
    byVoice.get(key).push(i);
  }
  for (const ids of byVoice.values()) {
    let cur = [];
    let curGroup = -1;
    let prevEnd = -1;
    const flush = () => { if (cur.length >= 2) runs.push(cur); cur = []; };
    for (const i of ids) {
      const n = notes[i];
      const g = groupIndex(boundaries, n.at);
      const contiguous = Math.abs(n.at - prevEnd) < 1e-6;
      const sameGroup = g === curGroup;
      const sameLevel = !cur.length || notes[cur[0]].level === n.level;
      if (cur.length && (!contiguous || !sameGroup || !sameLevel)) flush();
      if (!cur.length) curGroup = g;
      cur.push(i);
      prevEnd = n.at + n.dur;
    }
    flush();
  }
  if (!runs.length) return body;

  // run → 每个音要插的 beam 串
  const marks = new Map();
  for (const run of runs) {
    for (let k = 0; k < run.length; k++) {
      const i = run[k];
      const kind = k === 0 ? 'begin' : (k === run.length - 1 ? 'end' : 'continue');
      const parts = [];
      for (let lv = 1; lv <= notes[i].level; lv++) parts.push(`<beam number="${lv}">${kind}</beam>`);
      marks.set(i, parts.join(''));
    }
  }

  // 重新拼 body：把 beam 插到 <stem> 之后（没有 stem 就插在 <type> 之前）
  let out = '';
  let last = 0;
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    out += body.slice(last, n.start);
    let x = n.xml;
    const beamXml = marks.get(i);
    if (beamXml) {
      if (/<stem>[^<]*<\/stem>/.test(x)) {
        x = x.replace(/(<stem>[^<]*<\/stem>)/, `$1${beamXml}`);
      } else {
        // 单声部不写 <stem>：MusicXML 顺序是 type → dot* → beam → notations，
        // beam 要跨过附点插在 type（含 dot）之后（S5）。
        const m2 = /(<type>[^<]*<\/type>(?:<dot\/>)*)/.exec(x);
        if (m2) x = x.replace(m2[1], `${m2[1]}${beamXml}`);
        else x = x.replace(/(<\/type>)/, `$1${beamXml}`);
      }
    }
    out += x;
    last = n.end;
  }
  out += body.slice(last);
  return out;
}
