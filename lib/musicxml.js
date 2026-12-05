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
 * 把时长拆成可写符值序列（降序，和 = 量化后的时长）。
 * maxBeats 默认 4：4/4 里一个音符不能超过全音符；超出的部分会拆成多个全音符，
 * 由调用方用 tie 连起来（否则会写出 6/7 拍的"附点全音符"，谱面放不下）。
 */
export function decomposeBeats(dur, maxBeats = 4) {
  const cap = Number.isFinite(maxBeats) && maxBeats > 0 ? maxBeats : 4;
  let rem = quantizeBeats(dur);
  const out = [];
  while (rem > 1e-9) {
    const piece = STANDARD.find((s) => s.beats <= rem + 1e-9 && s.beats <= cap + 1e-9);
    if (!piece) { out.push({ beats: QGRID, type: '32nd', dots: 0 }); rem -= QGRID; continue; }
    out.push({ ...piece });
    rem -= piece.beats;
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
  const bpb = opt.beatsPerBar || (tsNum * 4) / tsDen;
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

  // 每个乐章：起点小节、小节数（各声部取最大）
  const mvPlan = [];
  let barCursor = 0;
  for (const mv of movements) {
    let maxBar = 0;
    for (const tr of tracks) {
      for (const n of tr.notes) {
        const b = n.beat ?? 0;
        if (b < mv.fromBeat || b >= mv.toBeat) continue;
        // 小节数按「结束拍」算，不能只看起点：跨小节长音的延续也必须有小节承载
        let end = b + quantizeBeats(Math.max(0, Number(n.dur) || 0));
        if (Number.isFinite(mv.toBeat) && end > mv.toBeat) end = mv.toBeat;
        let need = Math.max(1, Math.ceil((end - mv.fromBeat) / bpb - 1e-9));
        // 起点会被量化到 0.25 网格；若它被吸到下一小节（见 partBars 里的顺延），
        // 那一小节也得存在，否则这个音在乐章的最后一小节末尾会被整段丢掉。
        const snappedBar = Math.floor(Math.round((b - mv.fromBeat) / 0.25) * 0.25 / bpb + 1e-9);
        if (snappedBar + 1 > need) need = snappedBar + 1;
        if (need > maxBar) maxBar = need;
      }
    }
    if (maxBar === 0) continue;
    mvPlan.push({ ...mv, startBar: barCursor, bars: maxBar });
    barCursor += maxBar;
  }
  if (!mvPlan.length) throw new Error('没有可写谱的小节');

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
      const relBar = Math.floor((b - mv.fromBeat) / bpb + 1e-9);
      const idx = mv.startBar + relBar;
      if (idx < 0 || idx >= totalBars) continue;
      const atRaw = (b - mv.fromBeat) - relBar * bpb;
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
      if (remaining > limit + 1e-2) remaining = Math.max(0, Math.floor(limit / QGRID + 1e-9) * QGRID);
      if (remaining <= 0) { if (limit > 0) dropStat[pi]++; continue; }
      if (tr.is_drum) {
        // 鼓不做跨小节拆分（unpitched 不连音），但仍要和旋律轨走同一套「顺延」救援：
        // 小节内的量化会把起点吸到 0.25 网格，若被吸到小节线（或越过），排版阶段那句
        // `if (at >= bpb - 1e-9) continue;` 会把整颗鼓丢掉。这里先判定再落位——
        // 顺延到下一小节开头，不丢音、时值不减。
        // 目标小节由 mvPlan 的 snappedBar 逻辑提前备好（见上面的注释），所以不会越界；
        // 越界判断仍保留，防止乐章/轨切片异常时写出不存在的下标。
        let di = idx;
        let dat = at;
        if (Math.round(dat / 0.25) * 0.25 >= bpb - 1e-9) { di++; dat = 0; }
        if (di >= 0 && di < totalBars) {
          bars[di].push({ at: dat, dur: remaining, pitch: n.pitch, tieStart: false, tieStop: false, chainId, src: n });
        }
        continue;
      }
      let barIdx = idx;
      let segAt = at;
      let tieStop = false;
      while (remaining > 1e-6 && barIdx >= 0 && barIdx < totalBars) {
        const spanAvail = bpb - segAt;
        // 小节内的起点会被量化到 0.25 网格；若这段的起点会被吸到小节线（或越过），
        // 排版阶段会把它整段丢掉，但下一段仍带 tieStop → 孤立 stop（且时值被吃掉）。
        // 所以这里先判定：整段顺延到下一小节开头重排——不丢音符、不丢 tie 状态、长度不减。
        if (Math.round(segAt / 0.25) * 0.25 >= bpb - 1e-9) {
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
  const MAX_VOICES = 4;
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
    for (const mv of mvPlan) {
      for (let mi = 0; mi < mv.bars; mi++) {
        const idx = mv.startBar + mi;
        barNo++;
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
          if (at >= bpb - 1e-9) continue;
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
            out.push(`<backup><duration>${bpb * div}</duration></backup>`);
          }
          let cursor = 0;
          const groups = lanes.get(lane);
          for (let i = 0; i < groups.length; i++) {
            const g = groups[i];
            const nextAt = i + 1 < groups.length ? groups[i + 1].at : bpb;
            const span = Math.min(nextAt - g.at, bpb - g.at);
            if (g.at > cursor + 1e-6) {
              // 主声部照常写休止；副声部的空档用 forward（不画休止），
              // 否则整小节休止会和同小节另一声部的音符叠在一起，看着像多了一行。
              if (lane === 0) emitRests(out, g.at - cursor, div, voiceNo);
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
              const piece = decomposeBeats(Math.min(...alive.map((v) => v.remain)))[0];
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
          if (cursor < bpb - 1e-6) {
            if (lane === 0) emitRests(out, bpb - cursor, div, voiceNo);
            else out.push(forwardXml(bpb - cursor, div, voiceNo));
          }
        });
        // 整小节没有任何 lane（本小节该声部没有音）：补一整小节休止。
        // 空轨/静音段必须写满 1920 division，否则是零内容的 <measure></measure>（B2）。
        if (!laneIds.length) emitRests(out, bpb, div, multiVoicePart ? 1 : 0);

        const attrs = [];
        if (barNo === 1) {
          attrs.push(`<divisions>${div}</divisions>`);
          attrs.push(`<key><fifths>${fifths}</fifths></key>`);
          attrs.push(`<time><beats>${tsNum}</beats><beat-type>${tsDen}</beat-type></time>`);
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
        measures.push(`<measure number="${barNo}">${pageBreak}${attrXml}${mvHead}${tempoDir}${out.join('')}</measure>`);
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
function emitRests(out, durBeats, div, voice) {
  for (const piece of decomposeBeats(durBeats)) out.push(restXml(piece, div, voice));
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
