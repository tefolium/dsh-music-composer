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

/** 等 WASM 初始化完成（只等一次）。 */
function whenRuntimeReady(verovio) {
  return new Promise((resolve) => {
    if (verovio.module && verovio.module.calledRun) { resolve(); return; }
    const prev = verovio.module.onRuntimeInitialized;
    verovio.module.onRuntimeInitialized = () => {
      if (typeof prev === 'function') prev();
      resolve();
    };
    // 兜底：已在初始化的情形
    setTimeout(() => resolve(), 30000);
  });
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
