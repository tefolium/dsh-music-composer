# dsh-music-composer

音乐生成插件（DeepSeek Harness）：需求 → 乐谱 → MIDI → WAV → FLAC/MP3/OGG，并导出按音色分行的五线谱。

> **作者 / Author：** 双海诗音 in 大肥鱼
>
> **模型 / Model：** Hy4-flash（本插件由 Tencent Hunyuan Hy / hy4flash-free 模型编写）
>
> **版本 / Version：** 0.7.0

## 0.7.0 变更

- 谱面按印刷规范重做：**跨小节长音自动拆段并画连音线（tie）**，符杠不再越出小节线
- 小节号改为相对乐章起点计算（此前跨乐章会拉长页数）
- `score` 新增 `pdf_path`：出谱时直接输出整合 PDF（A4 纵向，所有页一本）
- 新增 `pdf` 工具：把一批 PNG/JPEG 或一个目录按顺序拼成整合 PDF（pdf-lib，纯 JS、本地、不联网）

## 0.6.0 变更

- `score` 工具新增 `midi_path` 参数：可直接从 `.mid` 出谱，不必把上千音符嵌进工具参数（与 `tracks` 二选一，`midi_path` 优先）。新增 `max_tracks` 限制谱表数。
- `smf.js` 新增 `smfToTracks()` / `smfTempoBpm()`：把 MIDI 按通道还原成 tracks 结构，并从 tempo 事件读 BPM。

## 0.5.0 变更

- 新增**设置页**（DSH 设置 → 音乐生成）：默认音源下拉、音源缓存目录、渲染增益、**ffmpeg 路径**四项可视化配置；改完即生效、不重启插件。
- Config 四字段改为 `.volatile()`：设置表单只投影 volatile 字段，同时支持热更新，避免中断正在渲染的任务。

## 0.4.0 变更

- 新增 `instruments` 工具：按当前音源查真实音色号（解析 SF2/SF3 phdr），避免照搬 GM 号写错音色
- 新增 `multitrack` 工具：单音色音源（中国笛/箫/口弦/二胡 CC0 采样）按通道分轨渲染后混音
- 新增 `finish` 工具：汇总交付物、提交文件卡片、给出输出目录、询问清理中间文件
- 修复 `forceProgram` 全局误用（曾把 GM 组真实音色号全抹成钢琴）；改为按组配置、GM 组不强制
- 修复 `defaultSoundfont=auto` 误选单音色音源的回归（auto 优先 GM 多音色音源）；默认改回 `generaluser-gs`
- 新增 3 个 CC0 中国民乐单音色音源目录；二胡采样本机转换为 SF2（origPitch 修正）
- 五线谱可另出白底 PNG；谱号按音区自适应
- 合规：补中国民乐 CC0 采样、构建工具（Polyphone / sf2utils 不随包分发）等声明

## 安装

仓库即标准 DSH bundle。克隆后安装：

```
dsh plugin --profile <你的profile> add <本目录绝对路径>
```

重启 Harness，新会话工具列表出现 `_dsh_external_dsh_music_composer_*` 八个工具。

## 工具

- `_dsh_external_dsh_music_composer_instruments` — 查当前音源的真实音色号（写谱前必查）
- `_dsh_external_dsh_music_composer_compose` — 乐谱 → .mid
- `_dsh_external_dsh_music_composer_render` — .mid → .wav → flac/mp3/ogg
- `_dsh_external_dsh_music_composer_score` — 乐谱 → 分音色五线谱 SVG（可另出白底 PNG）
- `_dsh_external_dsh_music_composer_soundfont` — 音源列举/下载
- `_dsh_external_dsh_music_composer_multitrack` — 单音色音源分轨渲染后混音（中国笛箫等专用音源）
- `_dsh_external_dsh_music_composer_finish` — 汇总交付物：提交文件卡片 + 输出文件夹 + 询问清理
- `_dsh_external_dsh_music_composer_ffmpeg` — 可选 ffmpeg 状态/安装

## 配置（插件设置页，或 profile cordis.patch.yml）

| 配置项 | 默认 | 说明 |
|---|---|---|
| `defaultSoundfont` | `generaluser-gs` | 音源：`generaluser-gs` / `fluid-r3` / `auto`（优先挑缓存中的 GM 多音色音源，绝不误选单音色）/ 自定义 .sf2/.sf3 绝对路径。**单音色音源（曲笛/北箫/口弦/二胡）不能设为主音源**，须用 `multitrack` 分组指定。 |
| `soundfontDir` | `~/.dsh-music-composer/soundfonts` | 音源缓存目录 |
| `defaultGain` | `0.5` | 渲染总增益 0-2 |
| `ffmpegPath` | 空 | ffmpeg 可执行文件路径。留空自动探测 PATH 与缓存目录；ffmpeg 不在默认位置时填这里。 |

四个字段均为 `.volatile()`：可在**设置页**直接修改并即时生效（不重启插件），也可写进 profile 配置：

```yaml
- id: dsh-music-composer
  name: '@local/dsh-music-composer'
  config:
    soundfontDir: 'D:\soundfonts'
    defaultGain: 0.5
    defaultSoundfont: generaluser-gs
    ffmpegPath: 'D:\tools\ffmpeg\bin\ffmpeg.exe'
```

## 依赖

FluidSynth 以 WASM 随 npm 依赖分发，目标机无需安装引擎/Python。音源与 ffmpeg 均按需下载、不随包分发。

## 许可证

**GPL-3.0-or-later**——取依赖链中要求最高的协议，以满足所有上游依赖。完整声明见 `THIRD_PARTY_NOTICES.md`，许可证全文见 `LICENSE`。

参考项目：zeroa234/dsh-midi-studio（BSD-3-Clause），详见 THIRD_PARTY_NOTICES.md 第三节。
