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
- **五线谱**：按音色分行——钢琴大谱表、谱号按各声部实际音区自适应（低音低音谱号、高音高音谱号）、鼓组打击乐谱号，每轨标乐器名。输出矢量 SVG（放大不糊），也可另出**白底 PNG**（`png_path` 参数，适合贴文档/打印）。
- **音源可选**：设置里 `defaultSoundfont` 可选 `auto` / `generaluser-gs` / `fluid-r3` / 自定义 .sf2/.sf3 路径；FluidR3 GM 可用 `soundfont` 工具按需下载；也支持把自己的音源放进缓存目录。（Arachno 为非商业 freeware，本项目不提供下载，用户可自备。）

## ffmpeg 是可选的

转码默认走纯 WASM 编码，已足够。若本机有 ffmpeg 会优先用它（更快）；ffmpeg 不在默认位置时，在插件设置里填 `ffmpegPath`（绝对路径）即可；没配置也没找到时会按需下载；下载失败自动回退 WASM，**不会中断出音频**。可用 `ffmpeg` 工具查看/安装状态。

## 用法（在对话里直接说）

> 写一段 60 秒的治愈系钢琴曲，C 大调，带一点弦乐铺底，导出 WAV 和 FLAC，顺便给我分音色五线谱。

我会依次调用 `compose` → `render` → `score`，把文件路径交给你。

## 工具一览

| 工具 | 作用 |
|---|---|
| `compose` | 乐谱 → .mid |
| `render` | .mid → .wav → 自选 flac/mp3/ogg |
| `score` | 乐谱 → 分音色五线谱 .svg（可另出白底 .png） |
| `soundfont` | 列出/下载音源 |
| `ffmpeg` | 查看/安装可选 ffmpeg |

## 许可证

GPL-3.0-or-later——取依赖链中要求最高的协议。引用/参考的开源项目与授权详情见随包的 `THIRD_PARTY_NOTICES.md`。
