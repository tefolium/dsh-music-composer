/**
 * @local/dsh-music-composer — 音乐生成插件
 *
 * 需求 → 乐谱 → MIDI → WAV → 自选格式（FLAC / MP3 / OGG），并生成分音色五线谱。
 * 渲染引擎 FluidSynth 以 WASM 随包（js-synthesizer），无需外部引擎。
 * 音源默认 GeneralUser GS，可列举/下载其它（FluidR3 GM）。Arachno 为非商业 freeware，不提供下载。
 * ffmpeg 纯可选：探测→按需下载→失败则纯 WASM 兜底，不随包分发。
 *
 * 许可证：GPL-3.0-or-later（取依赖链中要求最高的协议）
 * 第三方声明见 THIRD_PARTY_NOTICES.md
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { defineTool } from '@deepseek-ai/dsh-tools';
import z from '@deepseek-ai/schemastery';
import { composeSong } from './compose.js';
import { parseJianpuTracks, keyToMidi } from './jianpu.js';
import { writeSmf, songDurationSec, parseSmf, smfToTracks, smfTempoBpm, smfTimeSignatures, smfUnpairedNotes } from './smf.js';
import { renderMidi, disposeSynth } from './render.js';
import { writeWavFile } from './wav.js';
import { resolveFont, downloadFont, describeFonts, cacheDir } from './fontmgr.js';
import { listPresets } from './sfinfo.js';
import { transcode, ffmpegStatus, ensureFfmpeg } from './transcode.js';
import { scoreToSvg, svgToPng, inferKey } from './score.js';
import { renderWithVerovio } from './verovio-render.js';
import { imagesToPdf, pngBuffersToPdf, PAGE_SIZES } from './pdf.js';
import { renderMultitrack, applyQudiGainLimit } from './multitrack.js';
import { pickTextLang, localizeName, localizeTitle, hasCJK } from './text-lang.js';

export const name = '@local/dsh-music-composer';
export const inject = ['tools'];

// 四个字段都声明 .volatile()：DSH 设置表单只投影 volatile 字段，普通字段会被
// describe() 整个跳过（设置页拿不到命名空间）；volatile 还能让改设置「就地生效、不重启插件」，
// 避免中断正在渲染的任务。代价是 apply 里 config.field 是 { get() } 引用，需用 settings() 解包。
export const Config = z.object({
  defaultSoundfont: z.string().default('generaluser-gs').volatile().description('默认音源：generaluser-gs / fluid-r3 / auto（优先缓存中的 GM 多音色音源）/ 自定义 .sf2|.sf3 路径。单音色音源须用 multitrack 分组指定，不能设为主音源'),
  soundfontDir: z.string().default('~/.dsh-music-composer/soundfonts').volatile().description('音源缓存目录（下载的 .sf2/.sf3 放这里）'),
  defaultGain: z.number().default(0.5).volatile().description('渲染总增益 0-2'),
  ffmpegPath: z.string().default('').volatile().description('ffmpeg 可执行文件路径，留空自动探测；ffmpeg 不在默认位置时填绝对路径'),
  scoreTextLang: z.string().default('auto').volatile().description('谱面文字语言：auto（按操作系统语言：中文系统用中文名，其它用英文/拼音）/ zh（强制中文）/ en（强制英文）'),
});

/** 幂等解包 .volatile() 引用（{ get() }）；每次调用时重读，保证改设置后下一次工具调用即生效。 */
function unwrapConfig(raw) {
  const read = (v) => {
    let x = v, n = 0;
    while (x && typeof x === 'object' && typeof x.get === 'function' && n++ < 8) x = x.get();
    return x;
  };
  const out = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) out[k] = read(v);
  }
  return {
    defaultSoundfont: typeof out.defaultSoundfont === 'string' ? out.defaultSoundfont : 'generaluser-gs',
    soundfontDir: typeof out.soundfontDir === 'string' ? out.soundfontDir : '~/.dsh-music-composer/soundfonts',
    defaultGain: Number.isFinite(out.defaultGain) ? out.defaultGain : 0.5,
    ffmpegPath: typeof out.ffmpegPath === 'string' ? out.ffmpegPath : '',
    scoreTextLang: typeof out.scoreTextLang === 'string' && ['auto', 'zh', 'en'].includes(out.scoreTextLang)
      ? out.scoreTextLang : 'auto',
  };
}

const P = '_dsh_external_dsh_music_composer_';
const TOOL = {
  compose: P + 'compose',
  render: P + 'render',
  score: P + 'score',
  pdf: P + 'pdf',
  soundfont: P + 'soundfont',
  instruments: P + 'instruments',
  multitrack: P + 'multitrack',
  finish: P + 'finish',
  ffmpeg: P + 'ffmpeg',
  jianpu: P + 'jianpu',
};

const textOut = {
  schema: { type: 'string' },
  render: (_a, v) => [{ type: 'text', text: String(v) }],
};
const ensureParentDir = (p) => fs.mkdirSync(path.dirname(p), { recursive: true });

/**
 * spec_path 的轻量 schema 校验：这条入口绕过了 defineTool 的 tracks 参数 schema，
 * 坏 JSON 必须当场报错——不然 notes:"abc" / 缺 pitch / tpq:0 都会被静默写成
 * 坏 MIDI（音符全变 note=0），到 audio/谱面才暴露，归因很难。
 */
function validateComposeSpec(raw, where) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${where} 的内容必须是 JSON 对象`);
  if (raw.tpq !== undefined && (!Number.isInteger(raw.tpq) || raw.tpq < 1 || raw.tpq > 32767)) {
    throw new Error(`${where} 的 tpq 必须是 1-32767 的整数，收到 ${raw.tpq}`);
  }
  if (raw.timeSignature !== undefined) {
    const ts = raw.timeSignature;
    if (!ts || typeof ts !== 'object' || !Number.isInteger(ts.numerator) || ts.numerator < 1 || ts.numerator > 255
      || ![1, 2, 4, 8, 16, 32].includes(ts.denominator)) {
      throw new Error(`${where} 的 timeSignature 必须是 {numerator, denominator}（如 {"numerator":3,"denominator":4}），收到 ${JSON.stringify(ts)}`);
    }
  }
  if (raw.bpm !== undefined && (!Number.isFinite(raw.bpm) || raw.bpm <= 0 || raw.bpm > 400)) {
    throw new Error(`${where} 的 bpm 必须是 1-400 的数字，收到 ${JSON.stringify(raw.bpm)}`);
  }
  if (raw.title !== undefined && typeof raw.title !== 'string') {
    throw new Error(`${where} 的 title 必须是字符串，收到 ${JSON.stringify(raw.title)}`);
  }
  if (!Array.isArray(raw.tracks) || !raw.tracks.length) {
    throw new Error(`${where} 里没有 tracks（至少要一条声部）`);
  }
  raw.tracks.forEach((t, i) => {
    if (!t || typeof t !== 'object') throw new Error(`${where} 的 tracks[${i}] 必须是对象`);
    if (!Array.isArray(t.notes)) throw new Error(`${where} 的 tracks[${i}].notes 必须是数组`);
    t.notes.forEach((n, j) => {
      if (!n || typeof n !== 'object') throw new Error(`${where} 的 tracks[${i}].notes[${j}] 必须是对象`);
      for (const k of ['beat', 'dur', 'pitch']) {
        if (!Number.isFinite(n[k])) throw new Error(`${where} 的 tracks[${i}].notes[${j}].${k} 必须是数字`);
      }
    });
  });
}

/**
 * 拍号分母收敛到 musicxml 实际接受的那一个：MusicXML 的 beat-type 只认 1/2/4/8/16/32，
 * MIDI 里 dd≥6（分母 64/128）会被白名单回落到 4。摘要必须用同一个值，
 * 否则会出现「谱面写 6/4、提示写 6/1024」这种自相矛盾。
 */
const normalizeDen = (d) => ([1, 2, 4, 8, 16, 32].includes(d) ? d : 4);

export function apply(ctx, config) {
  // volatile 字段必须每次执行时才解包，不能缓存到闭包（否则改设置不生效）。
  const settings = () => unwrapConfig(config);
  // ── compose：结构化乐谱 → .mid ──────────────────────────────
  ctx.effect(() => ctx.tools.register(defineTool({
    name: TOOL.compose,
    description: [
      '把结构化乐谱写成 MIDI(.mid) 文件。每个 track 是一种音色，pitch 60=C4，beat/dur 单位为四分音符。',
      'tracks[].program 是 0-based 音色号，各音源实现不同，写谱前先用 instruments 查当前音源的真实号，勿照搬 GM 号。鼓轨设 is_drum=true（自动用通道 9）。',
      '',
      '【开工前按任务表确认，不要跳步】',
      '1) 先从用户话里判断：要不要制谱、要不要其他音频格式、要不要乐章画面描述、要不要多轨分轨渲染、要不要省 token（用简谱）。用户说清了就照做，不再追问。',
      '2) 判断不了的四项必须问一次（ask_user_question，一次性问完）：① 是否制谱；② 除 wav 外是否要 flac/mp3/ogg；③ 是否要乐章画面描述；④ 要不要省 token（用简谱写，不走 compose）。',
      '3) 谱子写法：用户明确说要省词元/token/币、且没有要求逐音力度时，改用 jianpu 工具（简谱 → MIDI），回复里给的谱子也写成简谱；没回应（超时）或用户没明确要省，一律默认用 compose。',
      '4) 问完等用户回应；一分钟内没有回应就按默认继续：出 midi + wav，**不制谱**，但**要写乐章画面描述**（默认出）；谱子写法默认 compose。',
      '5) 要制谱时走 score，默认只出 PDF（整合总谱），不再单独给一堆 SVG；用户明确要单独 SVG/PNG 才给。',
      '6) 乐章画面：写「当前人格对各乐章的印象画面」——若有人格插件（persona）就用人格的第一人称视角和口吻，写它在听这个乐章时看见什么（3-6 句，写意境、色彩、动作，不写技术术语）；没有人格时用你自己的口吻。默认要出，直接写进回复正文，不放进 PDF。',
      '7) 收尾用 finish 汇总并交付。',
    ].join('\n'),
    parameters: {
      midi_path: { type: 'string', required: true, description: '输出 .mid 绝对路径' },
      spec_path: { type: 'string', description: '大曲子用：读一个 JSON 文件（{bpm, title, tpq?, timeSignature?, tracks}），与 tracks 二选一。上千音符直接内联 tracks 会撞单次工具调用的输出上限，改用这个配合脚本生成 JSON。' },
      bpm: { type: 'number', description: '速度，缺省 100' },
      title: { type: 'string', description: '曲名' },
      time_signature: { type: 'string', description: '拍号，如 "3/4"、"6/8"，缺省 4/4。会写进 MIDI 的 FF 58 事件，score(midi_path) 才能读回正确拍号。' },
      overwrite: { type: 'boolean', description: '目标 .mid 已存在且非空时是否覆盖，缺省 false（拒绝，避免误覆盖源文件）' },
      tracks: {
        type: 'array',
        description: '音色轨列表，一种音色一条；与 spec_path 二选一（小曲子可直接内联）',
        items: {
          type: 'object', additionalProperties: true,
          properties: {
            name: { type: 'string', description: '乐器/声部名（会显示在五线谱上；非中文系统请给英文或拼音，如 Piano / Drums / Erhu，否则谱面会自动换成英文）' },
            program: { type: 'integer', description: '当前音源的 program 号（0-127，用 instruments 工具查，勿照搬 GM 号）' },
            is_drum: { type: 'boolean', description: '打击乐轨' },
            notes: {
              type: 'array', required: true,
              items: {
                type: 'object', additionalProperties: true,
                properties: {
                  beat: { type: 'number', required: true, description: '起始拍位（0 起）' },
                  dur: { type: 'number', required: true, description: '时值（拍）' },
                  pitch: { type: 'integer', required: true, description: 'MIDI 音高，60=C4' },
                  velocity: { type: 'integer', description: '力度 1-127，缺省 96' },
                },
              },
            },
          },
        },
      },
    },
    output: textOut,
    async execute(args) {
      // spec_path 与 tracks 二选一：大曲子把 spec 放磁盘，调用参数几乎不占 token。
      let spec;
      if (args.spec_path) {
        if (args.tracks && args.tracks.length) throw new Error('spec_path 与 tracks 只能给一个');
        const sp = path.resolve(args.spec_path);
        if (!fs.existsSync(sp)) throw new Error(`spec_path 不存在: ${args.spec_path}`);
        let raw;
        try {
          raw = JSON.parse(fs.readFileSync(sp, 'utf8'));
        } catch (e) {
          throw new Error(`spec_path 不是合法 JSON（${args.spec_path}）: ${e?.message || e}`);
        }
        if (!raw || typeof raw !== 'object') throw new Error('spec_path 的内容必须是 JSON 对象');
        validateComposeSpec(raw, 'spec_path');
        spec = { ...raw };
        // 显式参数优先于文件里的同名字段
        if (args.bpm !== undefined) spec.bpm = args.bpm;
        if (args.title !== undefined) spec.title = args.title;
      } else {
        if (!args.tracks || !args.tracks.length) throw new Error('tracks 不能为空：至少一条声部；大曲子请用 spec_path 从 JSON 读');
        spec = { bpm: args.bpm, title: args.title, tracks: args.tracks };
      }
      if (args.time_signature) {
        const m = /^(\d+)\s*\/\s*(\d+)$/.exec(String(args.time_signature).trim());
        if (!m) throw new Error(`time_signature 格式应为 "分子/分母"，收到：${args.time_signature}`);
        const num = Number(m[1]);
        const den = Number(m[2]);
        if (![1, 2, 4, 8, 16, 32].includes(den)) throw new Error(`time_signature 的分母必须是 1/2/4/8/16/32，收到：${den}`);
        if (!Number.isInteger(num) || num < 1 || num > 255) throw new Error(`time_signature 的分子必须在 1–255 之间，收到：${num}`);
        spec.timeSignature = { numerator: num, denominator: den };
      }
      const noteCount = spec.tracks.reduce((a, t) => a + (t.notes?.length || 0), 0);
      if (!noteCount) throw new Error('没有音符：每条 tracks[].notes 都不能为空');
      // 覆盖保护：空 MIDI 写进已有文件是真实的数据丢失（实测 711B → 65B）
      const target = path.resolve(args.midi_path);
      if (fs.existsSync(target) && fs.statSync(target).size > 0 && !args.overwrite) {
        throw new Error(`目标文件已存在且非空: ${args.midi_path}（确认要覆盖请传 overwrite: true）`);
      }
      const song = composeSong(spec);
      ensureParentDir(target);
      fs.writeFileSync(target, writeSmf(song));
      // 返回文案按 MIDI 里**实际写入**的拍号生成，不按 spec 声明：
      // conductor:false 时不写指挥轨，声明与事实会不一致。
      const tsList = smfTimeSignatures(song).list;
      const tsLine = tsList.length
        ? `拍号 ${tsList[0].numerator}/${tsList[0].denominator}（已写入 MIDI，score 可从 midi_path 读回）`
        : '拍号：未写入 MIDI（conductor:false 时不写指挥轨）';
      return `已生成 ${args.midi_path}\n音色轨 ${spec.tracks.length} 条 / 音符 ${noteCount} 个 / 约 ${songDurationSec(song).toFixed(1)} 秒（${spec.bpm ?? 100} BPM）\n${tsLine}\n下一步：render 出音频 · score 出分音色五线谱`;
    },
  })), 'composer: compose tool');

  // ── jianpu：简谱文本 → .mid（省 token 的写法）────────────────
  ctx.effect(() => ctx.tools.register(defineTool({
    name: TOOL.jianpu,
    description: [
      '简谱（数字谱）→ MIDI：用极少的 token 写旋律/和声，再转成 .mid。',
      '何时用：仅当用户明确说要省词元/token/币、且没有要求逐音力度/精细时值/连音线等简谱表达不了的细节时用本工具；否则一律用 compose。',
      '用本工具生成时，回复里给用户看的谱子也写成简谱（不以五线谱/JSON 代替）。',
      '每行一条声部：`声部名|program: 简谱`（program 可省，默认 0）。鼓轨写成 `Drums|!drum: 36 0 38 0 | ...`——数字直接是 MIDI 打击乐音高（36 底鼓、38 军鼓、42 闭镲，0 休止），自动走通道 9。',
      '简谱：1-7 唱名（1 = 调号主音，中音区；C 调时 1 = C4 = MIDI 60），0 休止；#4 / b7 升降；\' 高八度、, 低八度（可叠）；',
      '默认四分音符（1 拍），_ 每条减半（1_ = 八分、1__ = 十六分）、. 附点；- 延长一拍（独立 - 或紧跟数字 1-）；[1 3 5] 和弦；| 小节线。',
      '例：`Piano|0: 1 2 3 5 | 6 - 5 - |\\nBass|32: 1, - 5, - | 1, - - - |`',
      '转换后照常 render 出音频、score 出五线谱；鼓轨按上面 `!drum` 写法即可。',
    ].join('\n'),
    parameters: {
      midi_path: { type: 'string', required: true, description: '输出 .mid 绝对路径' },
      tracks: { type: 'string', required: true, description: '多行简谱；每行 `声部名|program: 简谱`（program 可省）。例："Piano|0: 1 2 3 5 | 6 - 5 - |\\nBass|32: 1, - 5, - |"' },
      bpm: { type: 'number', description: '速度，缺省 100' },
      title: { type: 'string', description: '曲名' },
      key: { type: 'string', description: '调号（1 是哪个音）：C / G / D / F / Bb 等，缺省 C（1 = C4 = MIDI 60）' },
      time_signature: { type: 'string', description: '拍号，如 "3/4"、"6/8"，缺省 4/4' },
      overwrite: { type: 'boolean', description: '目标 .mid 已存在且非空时是否覆盖，缺省 false（拒绝）' },
    },
    output: textOut,
    async execute(args) {
      const parsed = parseJianpuTracks(args.tracks, { key: args.key || 'C' });
      let timeSig = { numerator: 4, denominator: 4 };
      if (args.time_signature) {
        const m = /^(\d+)\s*\/\s*(\d+)$/.exec(String(args.time_signature).trim());
        if (!m) throw new Error(`time_signature 格式应为 "分子/分母"，收到：${args.time_signature}`);
        const num = Number(m[1]);
        const den = Number(m[2]);
        if (![1, 2, 4, 8, 16, 32].includes(den)) throw new Error(`time_signature 的分母必须是 1/2/4/8/16/32，收到：${den}`);
        if (!Number.isInteger(num) || num < 1 || num > 255) throw new Error(`time_signature 的分子必须在 1–255 之间，收到：${num}`);
        timeSig = { numerator: num, denominator: den };
      }
      const spec = { bpm: args.bpm, title: args.title, tracks: parsed.tracks, timeSignature: timeSig };
      const noteCount = parsed.tracks.reduce((a, t) => a + t.notes.length, 0);
      if (!noteCount) throw new Error('简谱里没有音符');
      const target = path.resolve(args.midi_path);
      if (fs.existsSync(target) && fs.statSync(target).size > 0 && !args.overwrite) {
        throw new Error(`目标文件已存在且非空: ${args.midi_path}（确认要覆盖请传 overwrite: true）`);
      }
      const song = composeSong(spec);
      ensureParentDir(target);
      fs.writeFileSync(target, writeSmf(song));
      const warns = parsed.warnings.length ? `\n${parsed.warnings.join('\n')}` : '';
      return `已生成 ${args.midi_path}（简谱 → MIDI）\n音色轨 ${parsed.tracks.length} 条 / 音符 ${noteCount} 个 / 约 ${songDurationSec(song).toFixed(1)} 秒（${args.bpm ?? 100} BPM）\n拍号 ${timeSig.numerator}/${timeSig.denominator} / 调号 ${args.key || 'C'}（1 = MIDI ${keyToMidi(args.key || 'C')}）${warns}\n下一步：render 出音频 · score 出分音色五线谱`;
    },
  })), 'composer: jianpu tool');

  // ── score：分音色五线谱 SVG ─────────────────────────────────
  ctx.effect(() => ctx.tools.register(defineTool({
    name: TOOL.score,
    description: '生成五线谱，A4 纵向（210×297mm）。默认只输出整合 PDF（一个文件、可打印），不单独给一堆 SVG；用户明确要单独文件时才给 svg_path/png_path。页眉是谱名；速度 M.M.=N 标在第一行谱表上方；调号由音符自动推断（可传 key 覆盖）并画在谱表开头；每条谱表左侧标乐器名与谱号。谱号按各声部音域自动选高音/低音/中音/次中音谱号（Verovio 路径；VexFlow 备选仍只分高/低音谱号），避免宽音域声部压到相邻谱表，鼓组用打击乐谱号。同一轨内重叠的音按真多声部排版（<backup> + <voice>，最多 6 个 voice），长音不被后起音截短。拍号支持任意（midi_path 自动读 MIDI，tracks 模式用 time_signature 指定，缺省 4/4）；MIDI 中途换拍号按各段实际拍号排版（换拍号点对齐到小节线，偏移会提示）；VexFlow 备选引擎固定 4/4、不支持多拍号。每轨一条谱表（钢琴暂不合并为大谱表）。乐谱来源二选一：midi_path（直接读 .mid，音符再多也不用嵌参数，推荐）或 tracks。谱面文字语言按操作系统语言决定：中文系统用中文名，其它系统自动用英文/拼音（Piano / Untitled），可用设置 scoreTextLang 强制。',
    parameters: {
      svg_path: { type: 'string', description: '可选：要单独 SVG 文件时给路径（多页自动加页码）。默认不出 SVG，只出 PDF' },
      midi_path: { type: 'string', description: '输入 .mid 绝对路径；给了就从 MIDI 直接出谱（与 tracks 二选一）' },
      png_path: { type: 'string', description: '另存白底 .png 的路径（可选，多页同样加页码）' },
      pdf_path: { type: 'string', description: '输出整合 PDF 的路径（可选）：所有页拼成一个 A4 纵向 PDF。midi_path 模式缺省=同目录同名 PDF；tracks 模式三选一（pdf_path / svg_path / png_path）至少要给一个。' },
      title: { type: 'string', description: '谱面标题（曲名）' },
      bpm: { type: 'number', description: '速度标记 M.M.=N（Maelzel 节拍器记号；midi_path 缺省从 MIDI tempo 读、读不到按 120；tracks 模式缺省 100）' },
      key: { type: 'string', description: '调号，如 C / G / D / F / Bb / Eb / A；缺省由音符自动推断' },
      movements: {
        type: 'array',
        description: '乐章分割：给了就按乐章分页，每个乐章另起一页',
        items: {
          type: 'object', additionalProperties: true,
          properties: {
            title: { type: 'string', description: '乐章名（如「I 白茶」）' },
            fromBeat: { type: 'number', required: true, description: '起始拍位' },
            toBeat: { type: 'number', required: true, description: '结束拍位（不含）' },
          },
        },
      },
      png_scale: { type: 'number', description: 'PNG 缩放倍数，缺省 2（1=1:1）' },
      max_tracks: { type: 'integer', description: 'midi_path 模式下最多画几条谱表，缺省全部' },
      time_signature: { type: 'string', description: '拍号，如 "3/4"、"6/8"、"5/4"。midi_path 模式缺省自动读取 MIDI 里的拍号（读不到按 4/4）；tracks 模式缺省按 4/4，想改就显式给。Verovio 引擎支持任意拍号；VexFlow 备选引擎仍固定 4/4。' },
      exact_time_signature: { type: 'boolean', description: '换拍号点不在小节线时是否按精确位置截短小节（缺省 false = 对齐到下一小节线）。精确模式会在谱面上隐藏那条假小节线、该小节不计号。' },
      beam: { type: 'boolean', description: '是否画连桁（缺省 true）。Verovio 不会自动分束，这里按拍组显式写 <beam>；传 false 关闭。' },
      engine: { type: 'string', enum: ['verovio', 'vexflow'], description: '排版引擎：verovio（缺省，印刷级）或 vexflow（内置备选，Verovio 不可用时）' },
      tracks: {
        type: 'array',
        description: '与 compose 相同的 tracks 结构；与 midi_path 二选一',
        items: {
          type: 'object', additionalProperties: true,
          properties: {
            name: { type: 'string' },
            program: { type: 'integer' },
            is_drum: { type: 'boolean' },
            notes: {
              type: 'array',
              items: {
                type: 'object', additionalProperties: true,
                properties: {
                  beat: { type: 'number', required: true },
                  dur: { type: 'number', required: true },
                  pitch: { type: 'integer', required: true },
                },
              },
            },
          },
        },
      },
    },
    output: textOut,
    async execute(args) {
      let tracks = args.tracks;
      let bpm = args.bpm;
      let sourceNote = '';
      const extraNotes = [];
      // 拍号：显式参数 > MIDI 里的第一个 timeSignature > 4/4
      let timeSig = { numerator: 4, denominator: 4 };
      let timeSigFromMidi = false;
      // 多拍号时传给 musicxml 的分段表（{beat,numerator,denominator}，与 notes[].beat 同一坐标系）
      let midiTsList = [];
      if (args.midi_path) {
        if (tracks && tracks.length) throw new Error('midi_path 与 tracks 只能给一个');
        const midiAbs = path.resolve(args.midi_path);
        if (!fs.existsSync(midiAbs)) throw new Error(`MIDI 不存在: ${args.midi_path}`);
        const song = parseSmf(fs.readFileSync(midiAbs));
        tracks = smfToTracks(song);
        if (!tracks.length) throw new Error('MIDI 里没有可绘制的音符');
        if (bpm === undefined) bpm = smfTempoBpm(song);
        // 四支矩阵（判据必须用 list/bad，不能用 smfTimeSignatureCount）：
        //   1 条合法 → 用它；0 条且 0 非法 → 4/4 并提示；有非法 → 提示忽略了几条；
        //   多条合法 → 交给 musicxml 按各段实际拍号排版；换拍号点对齐到小节线
        const { list: tsListAll, bad: badTs } = smfTimeSignatures(song);
        midiTsList = tsListAll;
        if (tsListAll.length) {
          timeSig = { numerator: tsListAll[0].numerator, denominator: tsListAll[0].denominator };
          timeSigFromMidi = true;
        }
        if (badTs > 0) {
          extraNotes.push(`注：MIDI 里有 ${badTs} 处非法拍号事件（分子/分母无效），已忽略。`);
        }
        // 多拍号的提示放到引擎分支里说（VexFlow 不认分段表，在这里说「按各段排版」就是假信息）
        if (!midiTsList.length && badTs === 0 && !args.time_signature) {
          extraNotes.push('注：MIDI 里没有拍号事件，谱面按 4/4 排版；要其它拍号请用 time_signature 参数。');
        }
        const up = smfUnpairedNotes(song);
        // 只把「真正没关的 noteOn」和「孤立的 noteOff」当异常：
        // 同音高重叠复奏（钢琴快速重复、多声部同音）会产生"配对异常"，但没丢音，不该报。
        if (up.openLeft || up.unpairedOff) {
          extraNotes.push(`注：MIDI 里有 ${up.openLeft} 个 noteOn 没有配对的 noteOff、${up.unpairedOff} 个孤立 noteOff；这些音会被丢弃或无法正常结束。`);
        }
        if (args.max_tracks && tracks.length > args.max_tracks) tracks = tracks.slice(0, args.max_tracks);
        sourceNote = `来源：${path.basename(midiAbs)}（${tracks.length} 条声部，${tracks.reduce((a, t) => a + t.notes.length, 0)} 个音符）\n`;
      } else if (!tracks || !tracks.length) {
        throw new Error('需要 midi_path 或 tracks 其中之一');
      }
      if (args.time_signature) {
        const m = /^(\d+)\s*\/\s*(\d+)$/.exec(String(args.time_signature).trim());
        if (!m) throw new Error(`time_signature 格式应为 "分子/分母"，收到：${args.time_signature}`);
        const den = Number(m[2]);
        if (![1, 2, 4, 8, 16, 32].includes(den)) throw new Error(`time_signature 的分母必须是 1/2/4/8/16/32，收到：${den}`);
        const num = Number(m[1]);
        if (num < 1 || num > 255) throw new Error(`time_signature 的分子必须在 1–255 之间，收到：${num}`);
        timeSig = { numerator: num, denominator: den };
        timeSigFromMidi = false;
      }
      // 谱面文字语言：按操作系统语言（或设置里的 scoreTextLang）决定中文/英文。
      // 非中文系统直接出英文/拼音名——不是赌它有没有中文字体，而是根本不留汉字；
      // 中文系统才实测一次字形（zh 分支唯一可能缺字体的场景：精简系统/容器），失败则降级并说明。
      const tl = await pickTextLang(settings());
      const rawTitle = args.title || '未命名';
      const title = localizeTitle(rawTitle, tl.lang);
      const movementTitles = (args.movements || []).map((m, i) => ({
        ...m, title: localizeTitle(m.title, tl.lang, i + 1, `Mov. ${i + 1}`),
      }));
      const rawTracks = tracks;
      tracks = tracks.map((t, i) => ({ ...t, name: localizeName(t.name || `声部 ${i + 1}`, tl.lang, i) }));
      const localized = tl.lang === 'en' && (
        hasCJK(rawTitle)
        || (args.movements || []).some((m) => hasCJK(m.title))
        || rawTracks.some((t) => hasCJK(t.name)));
      // 排版交给 Verovio（LGPL-3.0，WASM）：MusicXML → A4 分页 SVG。
      // 引擎可切回内置 VexFlow（engine:'vexflow'）以防 Verovio 不可用。
      // M5：先确定输出口径（默认只出 PDF），再渲染——不要白白渲染一遍再报错
      const wantSvg = Boolean(args.svg_path);
      const wantPng = Boolean(args.png_path);
      let wantPdf = Boolean(args.pdf_path);
      // args 不可扩展，默认 PDF 路径放局部变量
      let pdfPath = args.pdf_path;
      if (!wantSvg && !wantPng && !wantPdf) {
        if (args.midi_path) {
          // 默认：MIDI 同目录同名 PDF
          pdfPath = path.join(path.dirname(path.resolve(args.midi_path)),
            path.basename(args.midi_path).replace(/\.midi?$/i, '') + '.pdf');
          wantPdf = true;
        } else {
          throw new Error('至少要给 pdf_path（默认交付整合总谱 PDF），或 svg_path / png_path');
        }
      }

      let r;
      // 摘要首行显示的拍号：VexFlow 备选固定 4/4，不能显示请求值（否则与下面那句自相矛盾）。
      let shownTimeSig = timeSig;
      if (args.engine === 'vexflow') {
        r = await scoreToSvg({ bpm, tracks }, { title, key: args.key, movements: movementTitles, bpm, textLang: tl.lang });
        r = { pages: r.pages.map(p => ({ svg: p.svg, index: p.index ?? p.index, movement: p.movement })), key: r.key, warnings: [] };
        if (timeSig.numerator !== 4 || timeSig.denominator !== 4) {
          extraNotes.push(`注：VexFlow 备选引擎只支持 4/4，谱面仍按 4/4 排版（请求的是 ${timeSig.numerator}/${normalizeDen(timeSig.denominator)}）；要正确拍号请用默认的 verovio 引擎。`);
          shownTimeSig = { numerator: 4, denominator: 4 };
        }
        if (midiTsList.length > 1 && !args.time_signature) {
          // VexFlow 不认分段表，多拍号会被静默按单一 4/4 排——不能沉默
          extraNotes.push(`注：MIDI 里有 ${midiTsList.length} 处拍号事件，VexFlow 备选引擎不支持多拍号，只会按 4/4 排版；要正确拍号请用默认的 verovio 引擎。`);
        }
      } else {
        // 多拍号：显式 time_signature 优先（不传分段表），否则把 MIDI 的拍号序列交给 musicxml。
        const tsForScore = (!args.time_signature && midiTsList.length > 1)
          ? midiTsList.map((e) => ({ beat: e.beat, numerator: e.numerator, denominator: e.denominator }))
          : undefined;
        if (midiTsList.length > 1 && !args.time_signature) {
          const shown0 = `${midiTsList[0].numerator}/${normalizeDen(midiTsList[0].denominator)}`;
          // 精确模式下不写「已对齐到小节线」，否则与下面的「已按精确模式截短」自相矛盾
          extraNotes.push(`注：MIDI 里有 ${midiTsList.length} 处拍号事件，谱面按各段实际拍号排版（从 ${shown0} 起${args.exact_time_signature ? '' : '；换拍号点已对齐到小节线'}）。`);
        }
        const v = await renderWithVerovio({
          title, tracks, movements: movementTitles,
          bpm, key: args.key || inferKey(tracks),
          numerator: timeSig.numerator, denominator: timeSig.denominator,
          timeSignatures: tsForScore,
          snapToBar: args.exact_time_signature ? false : true,
          beam: args.beam,
        });
        r = { pages: v.pages.map(p => ({ svg: p.svg, index: p.index, movement: p.movement || '' })), key: v.key, warnings: v.warnings || [] };
      }
      // 摘要里的分母要用 musicxml 实际接受的那个：MIDI 里 dd≥6（分母 64/128）会被
      // 白名单回落到 4，谱面写 4 而摘要若照原值打印就自相矛盾。
      // 必须先声明再用：下面拼 extraNotes 时就要读它。
      const showDen = normalizeDen(shownTimeSig.denominator);
      if (timeSigFromMidi && !args.time_signature) {
        // VexFlow 时 shownTimeSig 已被改成 4/4，再说「读自 MIDI」就误导；
        // 多拍号也算降级（timeSig 可能是 4/4，但整首不止一个拍号）。
        const vexDowngraded = args.engine === 'vexflow'
          && (timeSig.numerator !== 4 || timeSig.denominator !== 4 || midiTsList.length > 1);
        extraNotes.push(vexDowngraded
          ? `拍号：MIDI 里是 ${timeSig.numerator}/${normalizeDen(timeSig.denominator)}${midiTsList.length > 1 ? '（多处拍号）' : ''}，但 VexFlow 按 4/4 排版。`
          : `拍号：${shownTimeSig.numerator}/${showDen}（读自 MIDI）`);
      }
      const multi = r.pages.length > 1;
      const outFiles = [];
      const pdfPngs = [];
      const stem = wantSvg ? args.svg_path.replace(/\.svg$/i, '') : '';
      for (const p of r.pages) {
        if (wantSvg) {
          ensureParentDir(args.svg_path);
          const file = multi ? `${stem}-${String(p.index).padStart(2, '0')}.svg` : args.svg_path;
          fs.writeFileSync(file, p.svg);
          outFiles.push({ file, page: p.index, movement: p.movement, bytes: p.svg.length });
        }
        if (wantPng || wantPdf) {
          const png = await svgToPng(p.svg, { scale: args.png_scale || 2, background: '#ffffff' });
          if (wantPng) {
            const pstem = args.png_path.replace(/\.png$/i, '');
            const pf = multi ? `${pstem}-${String(p.index).padStart(2, '0')}.png` : args.png_path;
            ensureParentDir(pf);
            fs.writeFileSync(pf, png);
          }
          if (wantPdf) pdfPngs.push(png);
        }
      }
      const lines = [
        `${sourceNote}已生成五线谱：${r.pages.length} 页 / A4 纵向 210×297mm / 拍号 ${shownTimeSig.numerator}/${showDen} / 调号 ${r.key} / 速度 ${bpm ?? 100}`,
        ...outFiles.map(f => `  ${f.file}${f.movement ? `（${f.movement}）` : ''} ${Math.round(f.bytes / 1024)}KB`),
        wantSvg ? 'SVG 矢量，可无损放大；直接打印即为 A4 一页。' : '',
        ...extraNotes,
      ];
      if (wantPng) lines.push(`白底 PNG 同步输出${multi ? '（带页码）' : ''}。`);
      if (wantPdf) {
        const pdf = await pngBuffersToPdf({ pngs: pdfPngs, pdfPath: pdfPath, title: args.title, pageSize: 'a4' });
        ensureParentDir(pdfPath);
        lines.push(`整合 PDF：${pdfPath}（${pdf.pages} 页 / ${(pdf.bytes / 1048576).toFixed(2)} MB / A4）`);
      }
      if (localized) {
        lines.push(tl.forced
          ? '注：已按设置强制英文，谱面文字用英文/拼音（Piano / Untitled）。'
          : `注：系统语言 ${tl.osLocale || '未知'}（非中文），谱面文字按英文/拼音输出（Piano / Untitled）。`);
      } else if (tl.degraded) {
        lines.push(`注：系统语言 ${tl.osLocale}，但本机未找到中文字体，谱面文字已降级为英文/拼音。`);
      }
      // renderWithVerovio 的提示（空乐章跳过、跨乐章截断、复调压平…）不能吞掉：
      // 用户只看到页数、看不到"整章消失"，等于这轮 warnings 白做（S3）。
      if (r.warnings && r.warnings.length) {
        lines.push('', '提示：', ...r.warnings.map((w) => `  ${w}`));
      }
      return lines.join('\n');
    },
  })), 'composer: score tool');

  // ── pdf：把图片拼成整合 PDF ────────────────────────────────
  ctx.effect(() => ctx.tools.register(defineTool({
    name: TOOL.pdf,
    description: '把一批图片（PNG/JPEG）按顺序拼成一个整合 PDF，每张图一页（A4 纵向，等比留白居中）。用于把 score 出的分页 PNG 合成一本可打印/可分发的小册子。pdf-lib 纯 JS，不联网。',
    parameters: {
      pdf_path: { type: 'string', required: true, description: '输出 PDF 绝对路径' },
      images: {
        type: 'array',
        description: '图片绝对路径，按页序。只支持 PNG/JPEG',
        items: { type: 'string' },
      },
      dir: { type: 'string', description: '也可以给目录 + pattern：把该目录下匹配的文件按文件名排序拼入' },
      pattern: { type: 'string', description: '与 dir 配合的正则（字符串），缺省匹配 .png 结尾' },
      title: { type: 'string', description: 'PDF 标题' },
      page_size: { type: 'string', enum: ['a4', 'a4-landscape', 'letter', 'letter-landscape'], description: '纸张，缺省 a4 纵向' },
      fit: { type: 'string', enum: ['contain', 'stretch'], description: '布局：contain 等比留白（缺省）/ stretch 拉伸铺满' },
    },
    output: textOut,
    async execute(args) {
      let images = args.images || [];
      if (!images.length && args.dir) {
        const dirAbs = path.resolve(args.dir);
        if (!fs.existsSync(dirAbs)) throw new Error(`目录不存在: ${args.dir}`);
        const re = new RegExp(args.pattern || '\\.png$', 'i');
        images = fs.readdirSync(dirAbs)
          .filter(f => re.test(f))
          .sort()
          .map(f => path.join(dirAbs, f));
        if (!images.length) throw new Error(`目录里没有匹配 ${args.pattern || '.png'} 的文件: ${args.dir}`);
      }
      if (!images.length) throw new Error('需要 images 或 dir+pattern');
      const r = await imagesToPdf({
        images, pdfPath: args.pdf_path, title: args.title,
        pageSize: args.page_size || 'a4', fit: args.fit || 'contain',
      });
      return [
        `已生成整合 PDF：${args.pdf_path}`,
        `${r.pages} 页 / ${(r.bytes / 1048576).toFixed(2)} MB / ${r.size}${args.fit === 'stretch' ? ' / 拉伸铺满' : ' / 等比留白'}`,
        '可直接打印或分发。',
      ].join('\n');
    },
  })), 'composer: pdf tool');

  // ── render：MIDI → WAV → 自选格式 ──────────────────────────
  ctx.effect(() => ctx.tools.register(defineTool({
    name: TOOL.render,
    description: '把 MIDI 渲染成音频。先出 WAV，再按 formats 转成目标格式（flac/mp3/ogg），原 WAV 默认保留。音源可选：内置 id（generaluser-gs/fluid-r3）或 .sf2/.sf3 绝对路径，缺省用默认音源（首次自动下载；会联网）。ffmpeg 可选：优先探测本机，没有则按需下载（会联网），下载失败自动用纯 WASM 编码兜底。',
    parameters: {
      midi_path: { type: 'string', required: true, description: '输入 .mid 绝对路径' },
      output_dir: { type: 'string', required: true, description: '输出目录绝对路径' },
      basename: { type: 'string', description: '输出文件名（不含扩展名），缺省取 MIDI 文件名' },
      formats: {
        type: 'array',
        description: '要导出的格式，可多选：wav/flac/mp3/ogg。缺省 [wav, mp3]',
        items: { type: 'string', enum: ['wav', 'flac', 'mp3', 'ogg'] },
      },
      soundfont: { type: 'string', description: '音源 id 或 .sf2/.sf3 路径，缺省用设置里的默认音源（defaultSoundfont，出厂 generaluser-gs）' },
      gain: { type: 'number', description: '总增益 0-2，缺省用设置里的 defaultGain（出厂 0.5）；曲笛（cn-qudi）音源上限 0.5（缺省也按 0.5）' },
      prefer_ffmpeg: { type: 'boolean', description: '是否优先用 ffmpeg，缺省 true；false 则纯 WASM' },
      allow_ffmpeg_download: { type: 'boolean', description: '本机无 ffmpeg 时是否允许联网下载，缺省 false（不下载，直接用纯 WASM 编码，最快）。设 true 才下载 ffmpeg（最长 45 秒，失败自动回退 WASM）' },
    },
    output: textOut,
    async execute(args, exec) {
      const fmtList = (args.formats && args.formats.length ? args.formats : ['wav', 'mp3']).map((f) => String(f).toLowerCase());
      for (const f of fmtList) {
        if (!['wav', 'flac', 'mp3', 'ogg'].includes(f)) throw new Error(`不支持的格式 ${f}，可选 wav/flac/mp3/ogg`);
      }
      const base = args.basename || path.basename(args.midi_path, path.extname(args.midi_path));
      fs.mkdirSync(args.output_dir, { recursive: true });
      const s = settings();
      const sf = await resolveFont(args.soundfont || s.defaultSoundfont || 'auto', s.soundfontDir);
      // 曲笛（cn-qudi）强度上限 0.5：采样响度偏大，gain 过高会明显不协调；缺省也按 0.5 走
      const gain = applyQudiGainLimit('render', sf.path, args.gain, s.defaultGain ?? 0.5, sf.font?.id);
      const r = await renderMidi({ midiPath: args.midi_path, soundfontPath: sf.path, gain });
      if (!r.samples[0].length) throw new Error('渲染结果为空（静音），请检查 MIDI 与音源');

      const lines = [`音源：${sf.font?.name || path.basename(sf.path)}（${path.basename(sf.path)}）`, `渲染：${r.durationSec.toFixed(1)} 秒 / ${r.renderMs}ms / 峰值 ${r.peak.toFixed(3)}`];
      for (const fmt of fmtList) {
        if (exec.signal?.aborted) throw new Error('已取消');
        const outPath = path.join(args.output_dir, `${base}.${fmt}`);
        if (fmt === 'wav') {
          writeWavFile(outPath, r.samples, r.sampleRate);
          lines.push(`  ✓ ${outPath} (${fs.statSync(outPath).size} bytes)`);
        } else {
          const wavTmp = path.join(args.output_dir, `${base}._render_tmp.wav`);
          writeWavFile(wavTmp, r.samples, r.sampleRate);
          try {
            const t = await transcode(wavTmp, outPath, fmt, {
              preferFfmpeg: args.prefer_ffmpeg !== false,
              allowDownload: args.allow_ffmpeg_download === true,
              ffmpegPath: settings().ffmpegPath || '',
              signal: exec.signal,
            });
            lines.push(`  ✓ ${outPath} (${t.bytes} bytes, ${t.engine === 'ffmpeg' ? 'ffmpeg' : 'WASM 编码'})`);
          } finally {
            fs.rmSync(wavTmp, { force: true });
          }
        }
      }
      return lines.join('\n');
    },
  })), 'composer: render tool');

  // ── soundfont：音源管理 ─────────────────────────────────────
  ctx.effect(() => ctx.tools.register(defineTool({
    name: TOOL.soundfont,
    description: '查看可选音源、按需下载（会联网）。默认 GeneralUser GS；另有 FluidR3 GM，以及 3 个 CC0 单音色中国民乐音源（曲笛/北箫/口弦，须配合 multitrack 分组使用，不能当主音源）。列出缓存目录中已有的 .sf2/.sf3（含用户自备）。',
    parameters: {
      action: { type: 'string', required: true, enum: ['list', 'download'], description: 'list=列出；download=下载指定音源' },
      id: { type: 'string', description: 'download 时必填：generaluser-gs / fluid-r3 / cn-qudi / cn-beixiao / cn-kouxian（后三者为 CC0 单音色中国民乐，须配合 multitrack）' },
    },
    output: textOut,
    async execute(args) {
      if (args.action === 'list') {
        const d = describeFonts(settings().soundfontDir);
        const lines = [`音源缓存目录：${d.dir}`, '', '内置可选：'];
        for (const b of d.builtins) lines.push(`  ${b.id} — ${b.name} (${b.size}) ${b.cached ? '[已缓存]' : '[未下载]'}：${b.desc}`);
        if (d.custom.length) { lines.push('', '自备音源：'); for (const c of d.custom) lines.push(`  ${c.name} (${c.size}) — 传给 render 的 soundfont 参数：${c.path}`); }
        lines.push('', '用法：soundfont action=download id=<id> 下载；或把 .sf2/.sf3 放进缓存目录。');
        return lines.join('\n');
      }
      if (args.action === 'download') {
        if (!args.id) throw new Error('download 时必须给 id');
        const r = await downloadFont(args.id, settings().soundfontDir);
        return `${r.downloaded ? '已下载' : '已在缓存中'}：${r.font.name}\n路径：${r.path}\n大小：${(r.size / 1048576).toFixed(1)} MB\n可在 render 的 soundfont 参数传 "${r.font.id}" 使用。`;
      }
      throw new Error(`未知 action：${args.action}`);
    },
  })), 'composer: soundfont tool');

  // ── instruments：列出当前音源的真实音色号 ──────────────────
  ctx.effect(() => ctx.tools.register(defineTool({
    name: TOOL.instruments,
    description: '列出音源里真实的音色号与名称（program 为 0-based）。不同 SoundFont 的音色号不同，GM 只是标准排布、各音源实现各异。写谱前先用本工具按乐器名查当前音源的 program 号，再填给 compose 的 tracks[].program，避免照搬 GM 号写错音色。可按关键词筛选（如 flute / guzheng / erhu / bell / drum）。',
    parameters: {
      soundfont: { type: 'string', description: '音源 id 或 .sf2/.sf3 路径，缺省用设置里的默认音源' },
      bank: { type: 'integer', description: '音色库 bank 号，缺省 0（GM 区）。可用本工具先看有哪些 bank' },
      query: { type: 'string', description: '按音色名筛选的关键词（大小写不敏感），如 flute / strings / drum' },
      limit: { type: 'number', description: '最多返回条数，缺省 128' },
    },
    output: textOut,
    async execute(args) {
      // 查询是轻量只读操作，绝不自动下载音源（与 render 不同）
      const st = settings();
      const sf = await resolveFont(args.soundfont || st.defaultSoundfont || 'auto', st.soundfontDir, true);
      if (!sf) {
        const d = describeFonts(st.soundfontDir);
        return `当前没有可用的音源缓存，无法查询音色（本工具不联网下载）。\n缓存目录：${d.dir}\n请用 soundfont action=download id=generaluser-gs 下载后再查，或把 .sf2/.sf3 放进该目录。`;
      }
      const r = listPresets(sf.path, { bank: args.bank, query: args.query, limit: args.limit });
      const lines = [
        `音源：${sf.font?.name || path.basename(sf.path)}`,
        `文件：${path.basename(sf.path)}（各 bank 音色总数见下）`,
        `可用 bank：${r.banks.join(', ')}（当前查看 bank ${r.bank}）`,
        `匹配音色：${r.total} 条${args.query ? `（关键词「${args.query}」）` : ''}`,
        '',
        'program : 音色名',
        ...r.presets.map(p => `  ${String(p.program).padStart(3)} : ${p.name}`),
      ];
      if (r.total > r.presets.length) lines.push('', `（仅显示前 ${r.presets.length} 条，可调大 limit 或用 query 筛选）`);
      lines.push('', '提示：compose 工具 tracks[].program 填这里的 program 号；bank 非 0 的音色需配合 bank select，当前 compose 主要用 bank 0。');
      return lines.join('\n');
    },
  })), 'composer: instruments tool');

  // ── multitrack：分音色用各自音源渲染后混音 ──────────────────
  ctx.effect(() => ctx.tools.register(defineTool({
    name: TOOL.multitrack,
    description: '分音色渲染再混音：用于单音色音源（如中国笛/箫/口弦 SF2，整个库只有一件乐器）。把 MIDI 按通道分组，每组用它自己的 .sf2/.sf3 单独渲染成 WAV，最后混合并归一。groups 里每组的 channels 是 MIDI 通道号（0-15），须与 compose 时各轨分配的通道一致（compose 按轨顺序自动分配；鼓轨固定通道 9）。写好后用 finish 交付。',
    parameters: {
      midi_path: { type: 'string', required: true, description: '输入 .mid 绝对路径' },
      output_dir: { type: 'string', required: true, description: '输出目录绝对路径' },
      basename: { type: 'string', description: '输出文件名（不含扩展名），缺省 multitrack' },
      groups: {
        type: 'array', required: true,
        description: '分组：每组 = 哪些通道 + 用哪个音源',
        items: {
          type: 'object', additionalProperties: true,
          properties: {
            label: { type: 'string', description: '组名（如「曲笛」）' },
            channels: { type: 'array', required: true, description: 'MIDI 通道号数组 0-15', items: { type: 'integer' } },
            soundfont: { type: 'string', required: true, description: '音源 id 或 .sf2/.sf3 绝对路径' },
            gain: { type: 'number', description: '混音增益，缺省 1；曲笛（cn-qudi）组缺省 0.5 且上限 0.5（超过会报错，采样响度偏大容易盖过其它声部）' },
            pan: { type: 'number', description: '声像 -1 左 .. 0 中 .. 1 右，缺省 0' },
            forceProgram: { type: 'integer', description: '仅单音色音源组需要：把该组的 program 强制为指定值（通常 0）。切勿给 GM 组设，否则真实音色号会被抹成钢琴导致音色错乱' },
          },
        },
      },
      normalize: { type: 'boolean', description: '是否峰值归一到 0.89，缺省 true' },
      keep_temp: { type: 'boolean', description: '是否保留分轨临时 WAV/MID，缺省 false' },
    },
    output: textOut,
    async execute(args) {
      const groups = [];
      for (const g of args.groups) {
        const sf = await resolveFont(g.soundfont, settings().soundfontDir, true);
        if (!sf) throw new Error(`分组「${g.label || '?'}」的音源未缓存: ${g.soundfont}。请先用 soundfont 工具下载，或给绝对路径。`);
        for (const ch of g.channels) {
          if (!Number.isInteger(ch) || ch < 0 || ch > 15) throw new Error(`分组「${g.label || '?'}」含非法通道 ${ch}（须 0-15）`);
        }
        groups.push({ ...g, soundfontPath: sf.path, soundfontId: sf.font?.id });
      }
      fs.mkdirSync(args.output_dir, { recursive: true });
      const r = await renderMultitrack(args.midi_path, groups, {
        outputDir: args.keep_temp ? args.output_dir : undefined,
        normalize: args.normalize !== false,
      });
      const base = args.basename || 'multitrack';
      const outWav = path.join(args.output_dir, `${base}.wav`);
      writeWavFile(outWav, r.samples, r.sampleRate);
      const lines = [
        `分轨渲染完成：${outWav}`,
        `混合 ${r.samples[0].length / r.sampleRate | 0} 秒 / ${r.sampleRate}Hz`,
        '',
        '各分组：',
        ...r.parts.map(p => `  ${p.label}: ${p.silent ? '静音（无音符或音源不含该音色）' : `${(p.frames / r.sampleRate).toFixed(1)}s, peak ${p.peak?.toFixed(3)}`}`),
      ];
      if (!args.keep_temp && r.dir) {
        try { fs.rmSync(r.dir, { recursive: true, force: true }); } catch { /* ignore */ }
      }
      return lines.join('\n');
    },
  })), 'composer: multitrack tool');

  // ── finish：汇总交付物，指导模型提交文件 + 询问清理 ────────
  ctx.effect(() => ctx.tools.register(defineTool({
    name: TOOL.finish,
    description: '作品完成后调用：汇总输出目录里的成品文件，给出交付清单与清理建议。调用后，模型必须用 present 工具把「优先级最高的成品文件」提交给用户（文件卡片，可一键打开），在回复里给出输出文件夹绝对路径，并用 ask_user_question 询问是否删除中间文件（.mid 源、临时 WAV、分轨片段、score-spec.json 等）。参数 output_dir 是本次作品的输出目录。',
    parameters: {
      output_dir: { type: 'string', required: true, description: '本次作品的输出目录绝对路径' },
    },
    output: textOut,
    async execute(args) {
      const dir = path.resolve(args.output_dir);
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`输出目录不存在: ${dir}`);
      const entries = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile());
      const withSize = entries.map(e => {
        const p = path.join(dir, e.name);
        return { name: e.name, path: p, size: fs.statSync(p).size };
      });
      // 分类：成品 vs 中间文件
      const isFinal = (n) => /\.(mp3|flac|ogg|wav|svg|png|pdf)$/i.test(n) && !/_render_tmp|part-\d|\.tmp\./i.test(n);
      const finals = withSize.filter(f => isFinal(f.name));
      const intermediates = withSize.filter(f => !isFinal(f.name));
      const fmt = (f) => `  ${f.name} (${(f.size / 1048576 >= 0.1 ? (f.size/1048576).toFixed(1)+' MB' : (f.size/1024).toFixed(0)+' KB')})`;
      const lines = [
        `输出文件夹：${dir}`,
        '',
        '成品文件（用 present 提交，优先前 4 个最重要的音频/谱面）：',
        ...(finals.length ? finals.map(fmt) : ['  （无成品文件）']),
        '',
        '中间文件（询问用户是否删除）：',
        ...(intermediates.length ? intermediates.map(fmt) : ['  （无中间文件）']),
        '',
        `统计：${finals.length} 个成品 / ${intermediates.length} 个中间文件`,
      ];
      return lines.join('\n');
    },
  })), 'composer: finish tool');

  // ── ffmpeg：可选工具状态/安装 ──────────────────────────────
  ctx.effect(() => ctx.tools.register(defineTool({
    name: TOOL.ffmpeg,
    description: '查看或安装可选 ffmpeg。转码默认纯 WASM 已足够；ffmpeg 可提供更快的编码。若设置里配置了 ffmpegPath，会优先用它（适用于 ffmpeg 不在默认位置）。install 会下载静态二进制到缓存目录（仅 Windows x64 自动下载，其它平台请自备）。下载失败不影响 WASM 兜底。',
    parameters: {
      action: { type: 'string', required: true, enum: ['status', 'install'], description: 'status=查看；install=按需下载' },
    },
    output: textOut,
    async execute(args) {
      if (args.action === 'status') {
        const conf = settings();
        const s = ffmpegStatus(conf.ffmpegPath || '');
        return `ffmpeg：${s.installed ? `已安装（${s.path}）` : '未安装'}\n配置路径：${conf.ffmpegPath || '（未设置，自动探测）'}\n缓存目录：${s.cacheDir}\n说明：未安装也能转码，会自动用纯 WASM 编码兜底。ffmpeg 不在默认位置时，在插件设置里填 ffmpegPath。`;
      }
      if (args.action === 'install') {
        const r = await ensureFfmpeg(true, settings().ffmpegPath || '');
        return r ? `ffmpeg 已就绪：${r.path}${r.downloaded ? '（新下载）' : '（本机已有/配置路径）'}` : 'ffmpeg 自动下载失败（可能无网络或非 Windows x64）。不影响使用：render 会自动用纯 WASM 编码兜底。若 ffmpeg 已在别处，请在插件设置里填 ffmpegPath。';
      }
      throw new Error(`未知 action：${args.action}`);
    },
  })), 'composer: ffmpeg tool');

  ctx.effect(() => () => disposeSynth());
}
