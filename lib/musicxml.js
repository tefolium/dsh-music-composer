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

/** 时值（拍）→ MusicXML type 名 */
function typeOf(dur) {
  if (dur >= 3.99) return 'whole';
  if (dur >= 2.99) return 'half';
  if (dur >= 1.99) return 'half';
  if (dur >= 1.49) return 'quarter';
  if (dur >= 0.99) return 'quarter';
  if (dur >= 0.74) return 'eighth';
  if (dur >= 0.49) return 'eighth';
  if (dur >= 0.37) return '16th';
  if (dur >= 0.24) return '16th';
  if (dur >= 0.18) return '32nd';
  return '32nd';
}
/** 附点数量（用于 3 拍=附点二分、1.5=附点四分、0.75=附点八分） */
function dotsOf(dur) {
  if (dur >= 2.9 && dur < 3.1) return 1;
  if (dur >= 1.45 && dur < 1.55) return 1;
  if (dur >= 0.72 && dur < 0.78) return 1;
  if (dur >= 0.36 && dur < 0.39) return 1;
  return 0;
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
  const bpb = opt.beatsPerBar || 4;
  const div = opt.divisions || 480;
  const bpm = opt.bpm || 100;
  const key = opt.key || 'C';
  const fifths = FIFTHS[key] ?? 0;
  const tracks = (opt.tracks || []).filter((t) => (t.notes || []).length > 0);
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
        const rel = Math.floor((b - mv.fromBeat) / bpb + 1e-9);
        if (rel + 1 > maxBar) maxBar = rel + 1;
      }
    }
    if (maxBar === 0) continue;
    mvPlan.push({ ...mv, startBar: barCursor, bars: maxBar });
    barCursor += maxBar;
  }
  if (!mvPlan.length) throw new Error('没有可写谱的小节');

  const totalBars = barCursor;

  // 每个声部：全局小节数组（每小节 → 音符段列表）
  const partBars = tracks.map((tr) => {
    const bars = Array.from({ length: totalBars }, () => []);
    for (const n of tr.notes) {
      const b = n.beat ?? 0;
      const mv = mvPlan.find((m) => b >= m.fromBeat && b < m.toBeat);
      if (!mv) continue;
      const relBar = Math.floor((b - mv.fromBeat) / bpb + 1e-9);
      const idx = mv.startBar + relBar;
      if (idx < 0 || idx >= totalBars) continue;
      const at = (b - mv.fromBeat) - relBar * bpb;
      bars[idx].push({ at, dur: n.dur ?? 1, pitch: n.pitch });
    }
    return bars;
  });

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const partsXml = [];
  tracks.forEach((tr, pi) => {
    const pid = `P${pi + 1}`;
    const bars = partBars[pi];
    const measures = [];
    // 该声部音域，决定谱号
    const pitches = tr.notes.map((n) => n.pitch);
    const avg = pitches.length ? pitches.reduce((a, b) => a + b, 0) / pitches.length : 60;
    const clef = tr.is_drum ? { sign: 'percussion', line: 2 } : (avg < 55 ? { sign: 'F', line: 4 } : { sign: 'G', line: 2 });
    let barNo = 0;
    for (const mv of mvPlan) {
      for (let mi = 0; mi < mv.bars; mi++) {
        const idx = mv.startBar + mi;
        barNo++;
        const notes = bars[idx].slice().sort((a, b) => a.at - b.at);
        const out = [];
        let cursor = 0;
        // 量化：把起点吸附到网格，用「到下一音的距离」定长度
        const grid = 0.25;
        const snapped = [];
        for (const n of notes) {
          const at = Math.round(n.at / grid) * grid;
          if (at >= bpb - 1e-9) continue;
          if (snapped.length && Math.abs(snapped[snapped.length - 1].at - at) < 1e-6) continue;
          snapped.push({ at, dur: n.dur, pitch: n.pitch });
        }
        for (let i = 0; i < snapped.length; i++) {
          const cur = snapped[i];
          const nextAt = i + 1 < snapped.length ? snapped[i + 1].at : bpb;
          const span = Math.min(nextAt - cur.at, bpb - cur.at);
          if (cur.at > cursor + 1e-6) {
            const rd = cur.at - cursor;
            out.push(restXml(rd, div));
            cursor = cur.at;
          }
          if (span <= 1e-6) continue;
          const dur = cur.dur >= span - 1e-6 ? span : Math.min(cur.dur, span);
          out.push(noteXml(cur.pitch, dur, div, tr.is_drum));
          cursor += dur;
        }
        if (cursor < bpb - 1e-6) out.push(restXml(bpb - cursor, div));

        const attrs = [];
        if (barNo === 1) {
          attrs.push(`<divisions>${div}</divisions>`);
          attrs.push(`<key><fifths>${fifths}</fifths></key>`);
          attrs.push(`<time><beats>${bpb}</beats><beat-type>4</beat-type></time>`);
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

function noteXml(pitch, durBeats, div, isDrum) {
  const dur = Math.max(1, Math.round(durBeats * div));
  const type = typeOf(durBeats);
  const dots = dotsOf(durBeats);
  const dotXml = dots ? '<dot/>'.repeat(dots) : '';
  if (isDrum) {
    return `<note><unpitched><display-step>B</display-step><display-octave>4</display-octave></unpitched>` +
      `<duration>${dur}</duration><type>${type}</type>${dotXml}</note>`;
  }
  return `<note>${pitchXml(pitch)}<duration>${dur}</duration><type>${type}</type>${dotXml}</note>`;
}

function restXml(durBeats, div) {
  const dur = Math.max(1, Math.round(durBeats * div));
  const type = typeOf(durBeats);
  const dots = dotsOf(durBeats);
  const dotXml = dots ? '<dot/>'.repeat(dots) : '';
  return `<note><rest/><duration>${dur}</duration><type>${type}</type>${dotXml}</note>`;
}
