/**
 * 谱面文字语言：按「操作系统语言」决定乐器名 / 曲名用中文还是英文。
 *
 * 判定（不依赖 DSH 界面语言，服务端拿不到它）：
 *   1. 显式配置 scoreTextLang = 'zh' | 'en' 优先；
 *   2. 否则看操作系统语言：zh* → 中文；其它（含 ja/ko/en）→ 英文 / 拼音；
 *   3. 只有 zh* 这一档才需要“本机确实有中文字形”，此时用一次极小渲染实测，
 *      失败就降级英文并提示——避免中文界面 + 精简系统（有 locale 没装 CJK 字体）出方块。
 *
 * 为什么 zh 档要实测：resvg 在没有任何 CJK 字体时不会报错，只会输出 ▯▯▯（实测见
 * _v93review/nocjk.png）。只赌 locale 会在 Linux 最小装/容器里翻车。
 *
 * 版权说明：本文件是本插件自写代码（GPL-3.0-or-later）。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** 含 CJK 统一表意汉字？ */
const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
export const hasCJK = (s) => CJK_RE.test(String(s ?? ''));

/** 常见乐器/声部中文 → 英文（未收录的退回声部编号，模型侧应直接给英文名） */
const NAME_DICT = {
  钢琴: 'Piano', 电钢琴: 'Electric Piano', 大钢琴: 'Grand Piano', 羽管键琴: 'Harpsichord',
  鼓: 'Drums', 架子鼓: 'Drum Kit', 打击乐: 'Percussion', 定音鼓: 'Timpani',
  二胡: 'Erhu', 曲笛: 'Dizi', 笛子: 'Dizi', 北箫: 'Xiao', 箫: 'Xiao', 口弦: 'Kouxian',
  古筝: 'Guzheng', 琵琶: 'Pipa', 扬琴: 'Yangqin', 唢呐: 'Suona', 笙: 'Sheng', 古琴: 'Guqin',
  长笛: 'Flute', 双簧管: 'Oboe', 单簧管: 'Clarinet', 巴松: 'Bassoon', 萨克斯: 'Saxophone',
  小号: 'Trumpet', 长号: 'Trombone', 圆号: 'Horn', 大号: 'Tuba',
  小提琴: 'Violin', 中提琴: 'Viola', 大提琴: 'Cello', 低音提琴: 'Contrabass', 弦乐: 'Strings',
  吉他: 'Guitar', 木吉他: 'Acoustic Guitar', 电吉他: 'Electric Guitar',
  贝斯: 'Bass', 低音贝斯: 'Bass', 竖琴: 'Harp', 合成器: 'Synth', 铺底: 'Pad',
  人声: 'Voice', 合唱: 'Choir', 钢琴伴奏: 'Piano Accompaniment',
  钟琴: 'Glockenspiel', 木鱼: 'Woodblock', 铃: 'Bell', 手鼓: 'Hand Drum',
};

const LOCALE_ENV = ['LC_ALL', 'LC_MESSAGES', 'LANG', 'LANGUAGE'];

/**
 * 操作系统语言（BCP-47 风格小写，如 zh-cn / en-us）。
 * Windows 上 LC_xxx / LANG 通常全为空（GUI 启动的进程不继承 shell 环境），此时靠 Intl；
 * 实测 Windows zh-CN 机器：env 全 undefined，Intl 返回 zh-CN，与 Get-WinSystemLocale 一致。
 */
export function osLocale() {
  for (const k of LOCALE_ENV) {
    const v = process.env[k];
    if (!v) continue;
    const first = String(v).split(':')[0].trim();   // LANGUAGE 可能是冒号分隔列表
    if (!first || first === 'C' || first === 'POSIX') continue;
    return first.split('.')[0].replace(/_/g, '-').toLowerCase();   // 去掉 .UTF-8 之类编码后缀
  }
  try {
    return String(Intl.DateTimeFormat().resolvedOptions().locale || '').replace(/_/g, '-').toLowerCase();
  } catch {
    return '';
  }
}

export const osIsChinese = () => /^zh\b/.test(osLocale());

const PROBE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24">'
  + '<rect width="24" height="24" fill="#ffffff"/>'
  + '<text x="2" y="18" font-size="18" fill="#000000">汉</text></svg>';

let cjkFontCache = null;

/**
 * 本机能否真的画出汉字（一次极小渲染实测，结果按进程缓存）。
 * 用 @napi-rs/canvas 解码 PNG 数墨迹像素：有墨迹 = 字形解析成功。
 */
export function canRenderCJK() {
  if (cjkFontCache !== null) return cjkFontCache;
  try {
    const { Resvg } = require('@resvg/resvg-js');
    const canvas = require('@napi-rs/canvas');
    const png = new Resvg(PROBE_SVG, { font: { loadSystemFonts: true } }).render().asPng();
    return Promise.resolve(canvas.loadImage(png)).then((img) => {
      const c = canvas.createCanvas(24, 24);
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, 24, 24).data;
      let ink = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 200) ink++;
      cjkFontCache = ink > 0;
      return cjkFontCache;
    }).catch(() => { cjkFontCache = false; return false; });
  } catch {
    cjkFontCache = false;
    return false;
  }
}

/**
 * 决定本次谱面用什么文字语言。
 * @param {object} conf  插件配置（settings() 的返回值）
 * @returns {Promise<{lang:'zh'|'en', osLocale:string, forced:boolean, degraded:boolean, cjkFont:boolean|null}>}
 */
export async function pickTextLang(conf) {
  const forcedRaw = String((conf && conf.scoreTextLang) || 'auto').toLowerCase();
  const loc = osLocale();
  if (forcedRaw === 'zh' || forcedRaw === 'en') {
    return { lang: forcedRaw, osLocale: loc, forced: true, degraded: false, cjkFont: null };
  }
  if (!/^zh\b/.test(loc)) {
    return { lang: 'en', osLocale: loc, forced: false, degraded: false, cjkFont: false };
  }
  const ok = await canRenderCJK();
  return { lang: ok ? 'zh' : 'en', osLocale: loc, forced: false, degraded: !ok, cjkFont: ok };
}

/** 乐器/声部名本地化：en 档遇到汉字就换英文，换不了就退回 Part N */
export function localizeName(name, lang, index = 0) {
  const s = String(name ?? '').trim();
  if (lang === 'zh' || !hasCJK(s)) return s;
  const hit = NAME_DICT[s];
  if (hit) return hit;
  const ascii = s.replace(/[^\x20-\x7e]/g, '').replace(/\s{2,}/g, ' ').trim();
  return ascii || `Part ${index + 1}`;
}

/** 曲名/乐章名本地化：en 档遇到汉字就换英文，换不了退回 Untitled / Mov. N
 *  注意：只有“剥离汉字后还剩足够字母”才采用剥离结果——否则「I 白茶」会变成没意义的「I」。 */
export function localizeTitle(title, lang, index = 0, fallback = 'Untitled') {
  const s = String(title ?? '').trim();
  if (lang === 'zh' || !hasCJK(s)) return s;
  const ascii = s.replace(/[^\x20-\x7e]/g, '').replace(/\s{2,}/g, ' ').trim();
  const letters = (ascii.match(/[A-Za-z]/g) || []).length;
  if (letters >= 3) return ascii;
  return index > 0 ? `Mov. ${index}` : fallback;
}
