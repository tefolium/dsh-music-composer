# 音乐生成 Music composer

> 作者：双海诗音 in 大肥鱼 · 模型：Hy4-flash（Tencent Hunyuan Hy / hy4flash-free）

用自然语言说清要什么（风格、情绪、调式、乐器、长度），我据此写出乐谱，然后一条链到底：

```
需求 → 结构化乐谱 → .mid → 渲染引擎 → .wav → 自选格式
                         └→ 分音色五线谱 .svg
```

## 能做什么

- **作曲**：把每个音色写成独立轨道，生成标准 MIDI(.mid)。
- **渲染**：FluidSynth（WASM 内嵌，无需外部引擎）把 MIDI 渲染成 WAV。
- **转码**：按需导出 FLAC / MP3 / OGG，原 WAV 可保留，MIDI 原文件始终保留。
- **五线谱**：按音色分行——钢琴大谱表、谱号按各声部实际音域自适应（高音/低音/中音/次中音，宽音域声部不再压到相邻谱表）、鼓组打击乐谱号，每轨标乐器名。同一轨内重叠的音按真多声部排版（`<backup>` + `<voice>`，最多 4 个 voice），长音不再被后起音截短。拍号支持任意（如 3/4、6/8、5/4、7/8）：`midi_path` 自动读 MIDI 拍号，`tracks` 模式用 `time_signature` 指定，缺省 4/4；MIDI 中途换拍号暂不支持。输出矢量 SVG（放大不糊），也可另出**白底 PNG**（`png_path` 参数，适合贴文档/打印）。
- **音源可选**：设置里 `defaultSoundfont` 可选 `generaluser-gs`（默认）/ `fluid-r3` / `auto`（优先缓存中的 GM 多音色音源）/ 自定义 .sf2/.sf3 路径。另可用 `soundfont` 工具按需下载 3 个 **CC0 单音色中国民乐音源**：`cn-qudi`（曲笛）、`cn-beixiao`（北箫）、`cn-kouxian`（口弦）——它们是单音色，须配合 `multitrack` 分轨渲染。二胡 `erhu.sf2` 由 CC0 采样本机转换生成，同样只用于 `multitrack`。（Arachno 为非商业 freeware，本项目不提供下载，用户可自备。）

## ffmpeg 是可选的

转码默认走纯 WASM 编码，已足够。若本机有 ffmpeg 会优先用它（更快）；ffmpeg 不在默认位置时，在插件设置里填 `ffmpegPath`（绝对路径）即可；没配置也没找到时会按需下载；下载失败自动回退 WASM，**不会中断出音频**。可用 `ffmpeg` 工具查看/安装状态。

## 用法（在对话里直接说）

> 写一段 60 秒的治愈系钢琴曲，C 大调，带一点弦乐铺底，导出 WAV 和 FLAC，顺便给我分音色五线谱。

标准流程：先用 `instruments` 查当前音源的真实音色号 → `compose` 写谱 → `render` 出音频 → `score` 出谱 → **`finish` 交付**。

## 作品完成后的交付动作（finish）

调用 `finish` 汇总输出目录后，模型会：

1. 用 `present` 把最重要的成品文件（音频 + 谱面）提交为文件卡片，用户可一键打开；
2. 在回复里给出**输出文件夹的绝对路径**；
3. 用 `ask_user_question` 询问**是否删除中间文件**（MIDI 源、临时 WAV、分轨片段、score-spec.json 等），由用户决定保留还是清理。

## 工具一览

| 工具 | 作用 |
|---|---|
| `instruments` | 查当前音源的真实音色号/bank/名称（写谱前必查） |
| `compose` | 乐谱 → .mid |
| `render` | .mid → .wav → 自选 flac/mp3/ogg |
| `score` | 乐谱 → 分音色五线谱 .svg（可另出白底 .png） |
| `soundfont` | 列出/下载音源 |
| `multitrack` | 单音色音源分轨渲染后混音（中国笛/箫等专用音源各渲各轨） |
| `finish` | 汇总交付物：提交文件卡片 + 输出文件夹 + 询问清理 |
| `ffmpeg` | 查看/安装可选 ffmpeg |

## 许可证

GPL-3.0-or-later——取依赖链中要求最高的协议。引用/参考的开源项目与授权详情见随包的 `THIRD_PARTY_NOTICES.md`。
