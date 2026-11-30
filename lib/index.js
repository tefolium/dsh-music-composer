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
import { composeSong, composeMidiBuffer } from './compose.js';
import { songDurationSec } from './smf.js';
import { renderMidi, disposeSynth } from './render.js';
import { writeWavFile } from './wav.js';
import { resolveFont, downloadFont, describeFonts, cacheDir } from './fontmgr.js';
import { transcode, ffmpegStatus, ensureFfmpeg } from './transcode.js';
import { scoreToSvg, svgToPng } from './score.js';

export const name = '@local/dsh-music-composer';
export const inject = ['tools'];

export const Config = z.object({
  // 音源选择：auto=自动用缓存里已有的、否则下载默认；也可填 generaluser-gs / fluid-r3 或 .sf2/.sf3 绝对路径。
  // 需要下载其它音源时用 soundfont 工具（它会询问并按需下载）。
  defaultSoundfont: z.string().default('auto').description('默认音源：auto / generaluser-gs / fluid-r3 / 自定义 .sf2|.sf3 路径'),
  soundfontDir: z.string().default('~/.dsh-music-composer/soundfonts').description('音源缓存目录（下载的 .sf2/.sf3 放这里）'),
  defaultGain: z.number().default(0.5).description('渲染总增益 0-2'),
  // ffmpeg 自定义路径：留空=自动探测 PATH 和缓存目录；填了则优先用这个路径（适用于 ffmpeg 不在默认位置）。
  ffmpegPath: z.string().default('').description('ffmpeg 可执行文件路径，留空自动探测；填绝对路径适用于 ffmpeg 不在 PATH 的情况'),
});

const P = '_dsh_external_dsh_music_composer_';
const TOOL = {
  compose: P + 'compose',
  render: P + 'render',
  score: P + 'score',
  soundfont: P + 'soundfont',
  ffmpeg: P + 'ffmpeg',
};

const textOut = {
  schema: { type: 'string' },
  render: (_a, v) => [{ type: 'text', text: String(v) }],
};
const ensureParentDir = (p) => fs.mkdirSync(path.dirname(p), { recursive: true });

export function apply(ctx, config) {
  // ── compose：结构化乐谱 → .mid ──────────────────────────────
  ctx.effect(() => ctx.tools.register(defineTool({
    name: TOOL.compose,
    description: '把结构化乐谱写成 MIDI(.mid) 文件。每个 track 是一种音色，pitch 60=C4，beat/dur 单位为四分音符。GM 音色号常用：0 钢琴、25 尼龙吉他、33 电贝司、49 弦乐、73 长笛；鼓轨设 is_drum=true（自动用通道 9）。写好后用 render 出音频，用 score 出五线谱。',
    parameters: {
      midi_path: { type: 'string', required: true, description: '输出 .mid 绝对路径' },
      bpm: { type: 'number', description: '速度，缺省 100' },
      title: { type: 'string', description: '曲名' },
      tracks: {
        type: 'array', required: true,
        description: '音色轨列表，一种音色一条',
        items: {
          type: 'object', additionalProperties: true,
          properties: {
            name: { type: 'string', description: '乐器/声部名（会显示在五线谱上）' },
            program: { type: 'integer', description: 'GM 音色号 0-127' },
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
      const spec = { bpm: args.bpm, title: args.title, tracks: args.tracks };
      const song = composeSong(spec);
      ensureParentDir(args.midi_path);
      fs.writeFileSync(args.midi_path, composeMidiBuffer(spec));
      const noteCount = args.tracks.reduce((a, t) => a + (t.notes?.length || 0), 0);
      return `已生成 ${args.midi_path}\n音色轨 ${args.tracks.length} 条 / 音符 ${noteCount} 个 / 约 ${songDurationSec(song).toFixed(1)} 秒（${args.bpm ?? 100} BPM）\n下一步：render 出音频 · score 出分音色五线谱`;
    },
  })), 'composer: compose tool');

  // ── score：分音色五线谱 SVG ─────────────────────────────────
  ctx.effect(() => ctx.tools.register(defineTool({
    name: TOOL.score,
    description: '把乐谱按音色分成独立谱表，生成五线谱 SVG（矢量，可打印）。谱号按各声部实际音区自适应（低音用低音谱号、高音用高音谱号），钢琴用大谱表、鼓组用打击乐谱号，每轨标乐器名。传 png_path 可另出白底 PNG。传入与 compose 相同的 tracks 结构。',
    parameters: {
      svg_path: { type: 'string', required: true, description: '输出 .svg 绝对路径' },
      png_path: { type: 'string', description: '另存白底 .png 的绝对路径（可选）' },
      title: { type: 'string', description: '谱面标题' },
      bpm: { type: 'number', description: '速度（仅标注用）' },
      width: { type: 'number', description: '画布宽度，缺省 1000' },
      png_scale: { type: 'number', description: 'PNG 缩放倍数，缺省 2（1=1:1）' },
      tracks: {
        type: 'array', required: true,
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
      const r = await scoreToSvg({ bpm: args.bpm, tracks: args.tracks }, { title: args.title, width: args.width });
      ensureParentDir(args.svg_path);
      fs.writeFileSync(args.svg_path, r.svg);
      const lines = [`已生成分音色五线谱 ${args.svg_path}`, `${r.systems} 条谱表 / ${r.width}×${r.height} / ${r.svg.length} 字节（SVG 矢量，放大不糊）`];
      if (args.png_path) {
        const png = await svgToPng(r.svg, { scale: args.png_scale || 2, background: '#ffffff' });
        ensureParentDir(args.png_path);
        fs.writeFileSync(args.png_path, png);
        lines.push(`白底 PNG：${args.png_path}（${png.length} 字节）`);
      }
      return lines.join('\n');
    },
  })), 'composer: score tool');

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
      soundfont: { type: 'string', description: '音源 id 或 .sf2/.sf3 路径，缺省 generaluser-gs' },
      gain: { type: 'number', description: '总增益 0-2，缺省 0.5' },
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
      const sf = await resolveFont(args.soundfont || config.defaultSoundfont || 'auto', config.soundfontDir);
      const r = await renderMidi({ midiPath: args.midi_path, soundfontPath: sf.path, gain: args.gain ?? config.defaultGain ?? 0.5 });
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
              ffmpegPath: config.ffmpegPath || '',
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
    description: '查看可选音源、按需下载（会联网）。默认 GeneralUser GS（已内置下载地址）；另有 FluidR3 GM。列出缓存目录中已有的 .sf2/.sf3（含用户自备）。下载后的 id 可直接传给 render 的 soundfont 参数。',
    parameters: {
      action: { type: 'string', required: true, enum: ['list', 'download'], description: 'list=列出；download=下载指定音源' },
      id: { type: 'string', description: 'download 时必填：generaluser-gs / fluid-r3' },
    },
    output: textOut,
    async execute(args) {
      if (args.action === 'list') {
        const d = describeFonts(config.soundfontDir);
        const lines = [`音源缓存目录：${d.dir}`, '', '内置可选：'];
        for (const b of d.builtins) lines.push(`  ${b.id} — ${b.name} (${b.size}) ${b.cached ? '[已缓存]' : '[未下载]'}：${b.desc}`);
        if (d.custom.length) { lines.push('', '自备音源：'); for (const c of d.custom) lines.push(`  ${c.name} (${c.size}) — 传给 render 的 soundfont 参数：${c.path}`); }
        lines.push('', '用法：soundfont action=download id=<id> 下载；或把 .sf2/.sf3 放进缓存目录。');
        return lines.join('\n');
      }
      if (args.action === 'download') {
        if (!args.id) throw new Error('download 时必须给 id');
        const r = await downloadFont(args.id, config.soundfontDir);
        return `${r.downloaded ? '已下载' : '已在缓存中'}：${r.font.name}\n路径：${r.path}\n大小：${(r.size / 1048576).toFixed(1)} MB\n可在 render 的 soundfont 参数传 "${r.font.id}" 使用。`;
      }
      throw new Error(`未知 action：${args.action}`);
    },
  })), 'composer: soundfont tool');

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
        const s = ffmpegStatus(config.ffmpegPath || '');
        return `ffmpeg：${s.installed ? `已安装（${s.path}）` : '未安装'}\n配置路径：${config.ffmpegPath || '（未设置，自动探测）'}\n缓存目录：${s.cacheDir}\n说明：未安装也能转码，会自动用纯 WASM 编码兜底。ffmpeg 不在默认位置时，在插件设置里填 ffmpegPath。`;
      }
      if (args.action === 'install') {
        const r = await ensureFfmpeg(true, config.ffmpegPath || '');
        return r ? `ffmpeg 已就绪：${r.path}${r.downloaded ? '（新下载）' : '（本机已有/配置路径）'}` : 'ffmpeg 自动下载失败（可能无网络或非 Windows x64）。不影响使用：render 会自动用纯 WASM 编码兜底。若 ffmpeg 已在别处，请在插件设置里填 ffmpegPath。';
      }
      throw new Error(`未知 action：${args.action}`);
    },
  })), 'composer: ffmpeg tool');

  ctx.effect(() => () => disposeSynth());
}
