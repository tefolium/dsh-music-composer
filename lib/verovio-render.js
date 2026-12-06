/**
 * 用 Verovio（LGPL-3.0，WASM 版）把 MusicXML 排成 A4 分页 SVG。
 *
 * 版权说明：
 *  - Verovio 由 RISM Digital Center 开发，LGPL-3.0-only，经 npm 包 `verovio` 以 WASM 形式调用。
 *  - 本文件只是调用它的适配层（GPL-3.0-or-later，本插件自写）。
 *  - smuflTextFont:'embedded' 让字形直接输出为 <path>，因此 PDF/PNG 渲染不依赖系统音乐字体。
 *
 * 乐章分页（M2）：
 *  MusicXML 里每乐章第一小节虽然带 <print new-page="yes"/>，但 Verovio 默认 breaks:'auto'
 *  会无视它（实测 3 个乐章只出 1 页）；而改成 breaks:'encoded' 又会整篇失去自动换行。
 *  所以这里按乐章分批排版：每个乐章单独切出音符子集（beat 平移到 0，否则小节会从中间算起），
 *  各自出一份 MusicXML 交给 Verovio 渲染，再把各乐章的页按顺序拼接。
 *  没有乐章或只有一个乐章时，行为与改动前完全一致（整篇一次渲染）。
 *
 * 切片的三个要点：
 *  - 该乐章没音符的声部也要保留（每轨一条谱表），空轨的谱号由 allPitches 决定；
 *  - 每个切片都把它自己的 toBeat 交给 musicxml 去 clamp，越界音/跨乐章长音不许多画小节；
 *  - movements 里 fromBeat/toBeat 必填，缺了直接报错，不去猜。
 *
 * toolkit 是 WASM 对象，用完即释放（renderOne 的 finally 与 whenRuntimeReady 的探针），
 * 否则每次调用都往 VerovioToolkit.instances 里挂一个，线性泄漏。
 */
import { createRequire } from 'node:module';
import { tracksToMusicXML, rebaseTimeSignatures, buildBarTable } from './musicxml.js';

const require = createRequire(import.meta.url);
let verovioModule = null;

function loadVerovio() {
  if (verovioModule) return verovioModule;
  const verovio = require('verovio');
  verovioModule = verovio;
  return verovio;
}

/**
 * 等 WASM 初始化完成（只等一次，结果缓存）。
 *
 * 注意：verovio 6.x 的 module 上没有 calledRun，也不能靠重设 onRuntimeInitialized
 * （已初始化后那个回调永远不会再触发）。可靠做法是**探针**：试着 new 一个 toolkit，
 * 成功即就绪；失败说明还在初始化，等回调。定时器必须清掉，否则进程会被拖住 30 秒。
 */
let readyPromise = null;
function whenRuntimeReady(verovio) {
  if (readyPromise) return readyPromise;
  readyPromise = new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const settle = (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (err) reject(err);
      else resolve();
    };
    // 探针：能建出 toolkit 就说明运行时已就绪；建完立刻释放，别把它挂在实例表上
    const probe = () => {
      let tk = null;
      try {
        tk = new verovio.toolkit();
        return Boolean(tk && typeof tk.getPageCount === 'function');
      } catch {
        return false; /* 还没好 */
      } finally {
        if (tk) { try { tk.destroy(); } catch { /* 构造半途失败时没有可释放的对象 */ } }
      }
    };
    if (probe()) { settle(); return; }
    const prev = verovio.module && verovio.module.onRuntimeInitialized;
    if (verovio.module) {
      verovio.module.onRuntimeInitialized = () => {
        if (typeof prev === 'function') prev();
        if (probe()) settle();
        else settle(new Error('Verovio WASM 初始化回调已触发，但 toolkit 仍不可用'));
      };
    }
    timer = setTimeout(() => {
      if (probe()) settle();
      else settle(new Error('Verovio WASM 初始化超时（30 秒）'));
    }, 30000);
  });
  // 失败（30 秒超时、初始化回调里探针仍失败）**不能留在缓存里**：否则之后每一次调用都
  // 拿到同一个 rejected promise，本进程内永久失败、再也无法重试。这里只清缓存——
  // 已经 await 这个 promise 的调用方照旧拿到它自己的拒绝，只是下一次调用会重新探针。
  readyPromise.catch(() => { readyPromise = null; });
  return readyPromise;
}

/** A4 纵向的排版参数（1/10 mm）。 */
function toolkitOptions(opt) {
  return {
    smuflTextFont: 'embedded',        // 字形转 path，脱离字体依赖
    pageWidth: 2100,                  // 1/10 mm → A4 宽 210mm
    pageHeight: 2970,                 // A4 高 297mm
    pageMarginTop: opt.marginTop ?? 420,
    pageMarginBottom: opt.marginBottom ?? 380,
    pageMarginLeft: opt.marginLeft ?? 380,
    pageMarginRight: opt.marginRight ?? 380,
    scale: opt.scale ?? 38,
    adjustPageHeight: false,
    header: 'auto',
    footer: 'auto',
  };
}

/**
 * 一次排版：MusicXML → 若干页 SVG（未编号，编号由调用方统一给）。
 *
 * toolkit 是 WASM 里的 C++ 对象，不释放就永远挂在 `VerovioToolkit.instances` 上
 * （每次调用线性泄漏）。所以用 try/finally 保证释放；SVG 字符串在 destroy 之前
 * 已经全部取进 out，释放之后不再碰 toolkit。
 * @returns {Array<{svg:string,width:number,height:number}>}
 */
function renderOne(verovio, musicxml, opt) {
  const tk = new verovio.toolkit();
  try {
    tk.setOptions(toolkitOptions(opt));
    tk.loadData(musicxml);
    const count = tk.getPageCount();
    const out = [];
    for (let i = 1; i <= count; i++) {
      out.push({ svg: tk.renderToSVG(i, {}), width: 210, height: 297 });
    }
    return out;
  } finally {
    try { tk.destroy(); } catch { /* 构造/加载失败时可能已无可释放 */ }
  }
}

/**
 * 切出 [from, to) 拍范围内的音符子集，并把 beat 平移到从 0 开始。
 *
 * 该乐章没有音符的声部（空轨）**保留**，不能整条丢掉：整篇渲染时每条轨都占一条谱表、
 * 没音的地方用休止符填满；逐乐章渲染若把静音声部扔掉，各乐章的编制就会不一样，
 * 谱表跟着上下位移，"每轨一条谱表"的承诺也就不成立。
 *
 * 但空轨上没有 notes 可以算音域，所以每轨额外带出 allPitches——该声部**切之前**
 * 原轨的全部音高（number[]，按原顺序，非有限值已剔除）。musicxml.js 用它定谱号，
 * 空轨才不会一律掉到中音谱号那一档。字段名是与 musicxml.js 约定的，不能改。
 */
function sliceTracks(tracks, from, to) {
  const out = [];
  for (const tr of (tracks || [])) {
    // 与 musicxml 的过滤保持一致：null/非对象轨直接跳过，不让多乐章路径单独崩
    if (!tr || typeof tr !== 'object') continue;
    const src = Array.isArray(tr.notes) ? tr.notes.filter((n) => n && typeof n === 'object') : [];
    const notes = [];
    for (const n of src) {
      const b = Number.isFinite(n.beat) ? n.beat : 0;
      if (b < from || b >= to) continue;
      notes.push({ ...n, beat: b - from });
    }
    const allPitches = src
      .map((n) => n.pitch)
      .filter((p) => Number.isFinite(p));
    out.push({ ...tr, notes, allPitches });
  }
  return out;
}

/**
 * 把页眉里的页码重写成全局序号 n（多乐章拼接后按全曲统一编号）。
 *
 * Verovio 的 header:'auto' 按**文档**编号：逐乐章各渲染一次时，每个乐章的页都从 1 数起，
 * 拼起来就会出现多个"第 2 页"（59 页的谱里页码重启 6 次），而这些页码会被 index.js
 * 烧进 PDF，用户直接看见。Verovio 没有页码偏移选项（212 个选项里没有，renderToSVG 传
 * pageNo/pageNumber/startPageNo 均无效），整篇一次性排版又会因 breaks 丢掉分行，
 * 所以只能在拼接后改数字：只动 <tspan class="num"> 里那串数字，标题、音符、坐标一个字节都不碰。
 * 乐章首页没有页码（标题占页眉，沿用全曲首页的既有惯例），正则不匹配时原样返回。
 */
const renum = (svg, n) => svg.replace(
  /(<tspan[^>]*class="num"[^>]*>[\s\S]*?<tspan[^>]*font-size="\d+px"[^>]*>)\d+(<\/tspan>)/,
  (m, a, b) => a + n + b);

/**
 * tracks → MusicXML → Verovio → 每页 SVG。
 *
 * 多个乐章时逐乐章排版再拼页（每乐章另起一页，与 movements 参数的承诺一致），
 * 拼完把页码重写成全曲统一序号；无乐章/单乐章时整篇一次渲染，页数与改动前一致，
 * 页码也完全不动。
 *
 * 跳过的乐章（区间内没音符、或没有可写谱的小节）会写进 warnings，不吞掉。
 *
 * @returns {Promise<{pages: Array<{svg:string,index:number,width:number,height:number,movement?:string}>, musicxml:string, key:string, warnings:string[]}>}
 */
export async function renderWithVerovio(opt) {
  const key = opt.key || 'C';
  // 过滤掉非对象项（如 [null]），但记住它在原数组里的下标——报错要指向用户真正传的那一项。
  const picked = (Array.isArray(opt.movements) ? opt.movements : [])
    .map((m, at) => ({ m, at }))
    .filter(({ m }) => m && typeof m === 'object');
  const movements = picked.map(({ m }) => m);
  const label = (i) => `movements[${picked[i].at}]`;

  // 乐章边界必填（tool schema 里也是 required）。缺了没法猜：只有 1 个乐章缺字段时，
  // 旧行为会退化成"没有可写谱的小节"这种误导报错；2 个都缺 toBeat 时，每个乐章都
  // 覆盖整曲，同一份谱被渲染两遍。toBeat 允许 Infinity（末乐章到结尾）。
  const noBeat = (v) => typeof v !== 'number' || Number.isNaN(v);
  if (movements.some((mv) => noBeat(mv.fromBeat) || noBeat(mv.toBeat))) {
    throw new Error('movements[].fromBeat 与 toBeat 均为必填');
  }
  // fromBeat 必须是有限数字：-Infinity 能通过上面的检查，却会让切片后的 beat 变成
  // Infinity 而被 musicxml 整章过滤掉，用户只看到一句"没有可写谱的小节"。
  movements.forEach((mv, i) => {
    if (!Number.isFinite(mv.fromBeat)) {
      throw new Error(`${label(i)}: fromBeat 必须是有限数字`);
    }
  });
  // 倒置/空区间直接报错。旧行为是循环里 `if (!(to > from)) continue` 悄悄丢掉这个乐章，
  // 用户只看到"少了一个乐章"，一行提示都没有。
  movements.forEach((mv, i) => {
    if (!(mv.toBeat > mv.fromBeat)) {
      throw new Error(`${label(i)}: toBeat 必须大于 fromBeat`);
    }
  });

  // 被跳过的乐章不静默：凑成提示返回给调用方（不用 console）
  const warnings = [];

  // 乐章起点不在小节线上：切片后该乐章的小节线会整体偏移（零提示是 bug）。
  // 判定必须用**渲染同一套** snapToBar 与**原始** fromBeat（musicxml 里切片后 fromBeat 恒为 0，
  // 在那里判永远不触发）；单乐章也要判，所以放在整篇早返回之前。
  // horizon 要夹住：fromBeat=4e7 时不夹会建 4e7 小节表（RSS 1.5GB / OOM abort）。
  {
    const tsForCheck = (Array.isArray(opt.timeSignatures) && opt.timeSignatures.length)
      ? opt.timeSignatures
      : [{ beat: 0, numerator: opt.numerator ?? 4, denominator: opt.denominator ?? 4 }];
    let misaligned = 0;
    for (const mv of movements) {
      const from = Number(mv.fromBeat) || 0;
      if (!(from > 0)) continue;
      const probe = buildBarTable(tsForCheck, Math.min(from + 1, 100001), { snapToBar: opt.snapToBar !== false });
      const bi = probe.barOf(from);
      if (Math.abs(probe.barStart(bi) - from) > 1e-9) misaligned++;
    }
    if (misaligned) {
      warnings.push(`乐章：${misaligned} 个乐章的起点不在小节线上，切片后该乐章的小节线会整体偏移；建议把 movements 的 fromBeat 对齐到小节线。`);
    }
  }

  const verovio = loadVerovio();
  await whenRuntimeReady(verovio);

  // ── 无乐章 / 单乐章：整篇一次渲染（行为与改动前一致） ──────────────
  if (movements.length <= 1) {
    // 递下去的是**过滤后**的 movements：把原始 opt 直接传下去的话，[null] 会在
    // musicxml 里炸成 TypeError（读 null 的 fromBeat），前面的过滤等于白做。
    const mvWarn = [];
    const musicxml = tracksToMusicXML({ ...opt, movements, warnings: mvWarn });
    for (const w of mvWarn) warnings.push(w);
    const pages = renderOne(verovio, musicxml, opt)
      .map((p, i) => ({ svg: p.svg, index: i + 1, width: p.width, height: p.height }));
    if (!pages.length) throw new Error('Verovio 没有输出任何页');
    return { pages, musicxml, key, warnings };
  }

  // 乐章区间覆盖检查：间隙里的音符会被切片静默丢掉，重叠区会被画两遍。
  // 只在多乐章路径有意义（单乐章已在上面的整篇路径返回）。
  {
    const coveredBy = (b) => movements.reduce((n, mv) => n + (b >= mv.fromBeat && b < mv.toBeat ? 1 : 0), 0);
    let lost = 0, dup = 0;
    for (const tr of (opt.tracks || [])) {
      if (!tr || !Array.isArray(tr.notes)) continue;
      for (const n of tr.notes) {
        if (!n || typeof n !== 'object') continue;
        const c = coveredBy(Number(n.beat) || 0);
        if (c === 0) lost++;
        else if (c > 1) dup++;
      }
    }
    if (lost) warnings.push(`乐章区间之间有 ${lost} 个音符未被任何乐章覆盖，谱面上会丢失；请检查 movements 的 fromBeat/toBeat`);
    if (dup) warnings.push(`乐章区间重叠，${dup} 个音符会被画进多个乐章`);
  }

  // ── 多乐章：逐乐章单独排版，再按顺序拼页 ─────────────────────────
  const pages = [];
  const xmls = [];
  for (const [i, mv] of movements.entries()) {
    const from = mv.fromBeat;
    // toBeat 可能是 Infinity（末乐章到结尾），所以不能用 Number.isFinite 判有无
    const to = mv.toBeat;
    const mvTitle = mv.title ? String(mv.title) : '';
    const who = mvTitle ? `${label(i)}（${mvTitle}）` : label(i);
    // 跨乐章边界被 clamp 的长音：下一乐章不接续，谱面上会少掉这段延音，不能静默
    let clipped = 0, clippedBeats = 0;
    if (Number.isFinite(to)) {
      for (const tr of (opt.tracks || [])) {
        if (!tr || !Array.isArray(tr.notes)) continue;
        for (const n of tr.notes) {
          if (!n || typeof n !== 'object') continue;
          const b = Number(n.beat) || 0;
          if (b < from || b >= to) continue;
          const end = b + Math.max(0, Number(n.dur) || 0);
          if (end > to + 1e-9) { clipped++; clippedBeats += end - to; }
        }
      }
    }
    if (clipped) {
      warnings.push(`${who}：${clipped} 个音跨乐章边界被截断，共 ${clippedBeats.toFixed(2)} 拍（下一乐章不接续）`);
    }
    const tracks = sliceTracks(opt.tracks, from, to);
    // 空乐章：整段一个音都没有，不产出空白页。
    // 注意判的是"有没有音符"而不是"是不是空轨"——静音声部现在照样保留。
    if (!tracks.some((tr) => tr.notes.length > 0)) {
      warnings.push(`${who}：区间内没有音符，已跳过`);
      continue;
    }
    // 谱面标题带上乐章名，这样每页页眉都能看出是哪个乐章
    const title = mvTitle ? `${opt.title || '未命名'} — ${mvTitle}` : (opt.title || '未命名');
    let musicxml;
    const mvWarn = [];
    try {
      musicxml = tracksToMusicXML({
        ...opt,
        title,
        tracks,
        // 乐章切片后 notes[].beat 已经 -from，拍号事件也要同样平移并带上起点前生效的那个
        timeSignatures: rebaseTimeSignatures(opt.timeSignatures, from, to),
        warnings: mvWarn,
        // 单乐章的 movements：只为了把该乐章上界交给 musicxml 去 clamp
        // （长音跨乐章、越界音都要按 toBeat 截断，否则会多出小节）。
        // title 留空：乐章名已经加在页眉标题里，再写一次 words 会重复一行；
        // 数组只有 1 项，musicxml 里 `mvPlan.indexOf(mv) > 0` 的分页分支不会触发。
        movements: [{
          title: '',
          fromBeat: 0,
          toBeat: Number.isFinite(to) ? to - from : Infinity,
        }],
      });
    } catch (e) {
      // 该乐章没有可写谱的小节（musicxml 的检查）：跳过，但要说清楚
      warnings.push(`${who}：已跳过（${e && e.message ? e.message : String(e)}）`);
      continue;
    }
    xmls.push(musicxml);
    for (const w of mvWarn) warnings.push(`${who}：${w}`);
    for (const p of renderOne(verovio, musicxml, opt)) {
      const index = pages.length + 1;
      // 每乐章首页沿用"标题占页眉"的惯例（那一页本来就没有页码，renum 不匹配、原样返回）；
      // 其余页按**全曲**序号重写，否则每个乐章的页码都会从 2 数起，同一份谱出现多个"第 2 页"。
      pages.push({ svg: renum(p.svg, index), index, width: p.width, height: p.height, movement: mvTitle });
    }
  }

  if (!pages.length) {
    // 走到这里说明每个乐章区间里都没有音符。拿同一组 movements 再整篇渲染必然在
    // musicxml 里抛「没有可写谱的小节」，那条"已退回整篇渲染"的提示永远送不到调用方；
    // 直接给出准确原因，并把已收集的 warnings 附在错误里。
    const detail = warnings.length ? `（${warnings.join('；')}）` : '';
    throw new Error(`所有乐章区间内都没有音符，无法制谱${detail}`);
  }

  return { pages, musicxml: xmls.join('\n'), key, warnings };
}
