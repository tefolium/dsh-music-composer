/**
 * 用 Verovio（LGPL-3.0，WASM 版）把 MusicXML 排成 A4 分页 SVG。
 *
 * 版权说明：
 *  - Verovio 由 RISM Digital Center 开发，LGPL-3.0-only，经 npm 包 `verovio` 以 WASM 形式调用。
 *  - 本文件只是调用它的适配层（GPL-3.0-or-later，本插件自写）。
 *  - smuflTextFont:'embedded' 让字形直接输出为 <path>，因此 PDF/PNG 渲染不依赖系统音乐字体。
 */
import { createRequire } from 'node:module';
import { tracksToMusicXML } from './musicxml.js';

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
    // 探针：能建出 toolkit 就说明运行时已就绪
    const probe = () => {
      try {
        const tk = new verovio.toolkit();
        if (tk && typeof tk.getPageCount === 'function') return true;
      } catch { /* 还没好 */ }
      return false;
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
  return readyPromise;
}

/**
 * tracks → MusicXML → Verovio → 每页 SVG。
 * @returns {Promise<{pages: Array<{svg:string,index:number,width:number,height:number}>, musicxml:string, key:string}>}
 */
export async function renderWithVerovio(opt) {
  const verovio = loadVerovio();
  await whenRuntimeReady(verovio);

  const musicxml = tracksToMusicXML(opt);
  const tk = new verovio.toolkit();
  tk.setOptions({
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
  });
  tk.loadData(musicxml);
  const count = tk.getPageCount();
  const pages = [];
  for (let i = 1; i <= count; i++) {
    pages.push({ svg: tk.renderToSVG(i, {}), index: i, width: 210, height: 297 });
  }
  if (!pages.length) throw new Error('Verovio 没有输出任何页');
  return { pages, musicxml, key: opt.key || 'C' };
}
