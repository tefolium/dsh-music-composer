import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** A4 纵向（pt） */
export const PAGE_SIZES = {
  a4: [595.28, 841.89],
  'a4-landscape': [841.89, 595.28],
  letter: [612, 792],
  'letter-landscape': [792, 612],
};

/**
 * 把一批图片（PNG/JPEG）按顺序拼成一个 PDF，每张图一页。
 * 用 pdf-lib（纯 JS，无原生依赖、不联网）。
 * @param {object} opt
 * @param {string[]} opt.images  图片绝对路径数组，按页序
 * @param {string} opt.pdfPath   输出 PDF 绝对路径
 * @param {string} [opt.title]   PDF 标题
 * @param {'a4'|'a4-landscape'|'letter'|'letter-landscape'} [opt.pageSize='a4']
 * @param {boolean} [opt.fit='contain'] 'contain' 等比留白 | 'stretch' 拉伸铺满
 * @returns {Promise<{bytes:number,pages:number,size:string}>}
 */
export async function imagesToPdf(opt) {
  const { PDFDocument } = require('pdf-lib');
  const size = PAGE_SIZES[opt.pageSize || 'a4'];
  if (!size) throw new Error(`未知纸张: ${opt.pageSize}（可用 ${Object.keys(PAGE_SIZES).join(' / ')}）`);
  const images = (opt.images || []).filter(Boolean);
  if (!images.length) throw new Error('没有可拼入 PDF 的图片');

  const pdf = await PDFDocument.create();
  if (opt.title) pdf.setTitle(opt.title);
  pdf.setCreator('dsh-music-composer');

  let embedded = 0;
  for (const file of images) {
    const abs = path.resolve(file);
    if (!fs.existsSync(abs)) throw new Error(`图片不存在: ${file}`);
    const data = fs.readFileSync(abs);
    const lower = abs.toLowerCase();
    let img;
    if (lower.endsWith('.png')) img = await pdf.embedPng(data);
    else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) img = await pdf.embedJpg(data);
    else throw new Error(`只支持 PNG/JPEG: ${path.basename(file)}`);

    const page = pdf.addPage(size);
    const [pw, ph] = size;
    if (opt.fit === 'stretch') {
      page.drawImage(img, { x: 0, y: 0, width: pw, height: ph });
    } else {
      // 等比缩放居中（contain）
      const scale = Math.min(pw / img.width, ph / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
    }
    embedded++;
  }

  const bytes = await pdf.save();
  fs.mkdirSync(path.dirname(path.resolve(opt.pdfPath)), { recursive: true });
  fs.writeFileSync(path.resolve(opt.pdfPath), bytes);
  return { bytes: bytes.length, pages: embedded, size: opt.pageSize || 'a4' };
}

/**
 * 用内存里的 PNG buffer 直接拼 PDF（score 出谱时复用，省一次落盘再读）。
 * @param {object} opt { pngs: Buffer[], pdfPath, title, pageSize }
 */
export async function pngBuffersToPdf(opt) {
  const { PDFDocument } = require('pdf-lib');
  const size = PAGE_SIZES[opt.pageSize || 'a4'];
  const pngs = (opt.pngs || []).filter(Boolean);
  if (!pngs.length) throw new Error('没有可拼入 PDF 的页面');
  const pdf = await PDFDocument.create();
  if (opt.title) pdf.setTitle(opt.title);
  pdf.setCreator('dsh-music-composer');
  for (const buf of pngs) {
    const img = await pdf.embedPng(buf);
    const page = pdf.addPage(size);
    const [pw, ph] = size;
    const scale = Math.min(pw / img.width, ph / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  }
  const bytes = await pdf.save();
  fs.mkdirSync(path.dirname(path.resolve(opt.pdfPath)), { recursive: true });
  fs.writeFileSync(path.resolve(opt.pdfPath), bytes);
  return { bytes: bytes.length, pages: pngs.length, size: opt.pageSize || 'a4' };
}
