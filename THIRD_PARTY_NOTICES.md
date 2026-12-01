# 第三方声明 / Third-party notices

本项目 `dsh-music-composer` 的**自有代码**以 **GPL-3.0-or-later** 开源（许可证全文见 [LICENSE](./LICENSE)）。这是依用户要求，取依赖链中要求最高的协议作为本项目代码的授权。

**重要说明**：各第三方依赖仍按其各自的原始许可证分发，GPL 并不改变或"覆盖"它们的授权。使用/再分发本项目时，必须同时遵守下列每一项组件的许可证义务（尤其 LGPL-2.1-or-later、LGPL-3.0、OFL-1.1）。若你的使用场景与某组件许可证冲突，请自行评估或替换该依赖。

本文件列出项目中引用、借鉴或分发的全部开源项目与来源；许可证信息于 2026-11-30 核对。

## 一、随包分发的运行时依赖

| 组件 | 实装版本 | 许可证 | 用途 | 来源 |
|---|---|---|---|---|
| js-synthesizer | 1.13.0 | BSD-3-Clause | FluidSynth WASM 渲染引擎（MIDI → PCM） | https://github.com/jet2jet/js-synthesizer |
| └ 内嵌 libfluidsynth | 2.4.6 | LGPL-2.1-or-later | 实际合成引擎，以 WASM 内嵌于 js-synthesizer | https://github.com/FluidSynth/fluidsynth / https://github.com/songsterr/fluidsynth-emscripten |
| @breezystack/lamejs | 1.2.7 | LGPL-3.0 | 纯 JS MP3 编码 | https://github.com/shijinyu/lamejs （原版作者 Alex Zhukov / zhuker/lamejs） |
| @audio/encode-ogg | 1.3.1 | MIT（内嵌 Vorbis WASM） | WASM OGG Vorbis 编码 | https://www.npmjs.com/package/@audio/encode-ogg ，底层 wasm-media-encoders@0.7.0（MIT） |
| @audio/encode-flac | 1.4.3 | MIT（内嵌 libflac.js MIT + libFLAC BSD-3） | WASM FLAC 编码 | https://www.npmjs.com/package/@audio/encode-flac ，内嵌 LICENSE.libflac（DFKI GmbH / Josh Coalson / Xiph.Org） |
| vexflow | 5.10.0 | MIT（内嵌 Bravura 字体 SIL OFL-1.1） | 五线谱 SVG 绘制 | https://github.com/vexflow/vexflow |
| └ Bravura 字体 | 1.0 | SIL OFL-1.1（含保留字体名 RFN） | 音乐符号字体，以 base64 woff2 内嵌于生成的 SVG | https://github.com/steinbergmedia/bravura ，字体名 "Bravura" 为 Steinberg 保留，衍生版本不得使用该名称 |
| jsdom | 31.0.1 | MIT（另有传递依赖，见 npm ls） | Node 下为 VexFlow 提供 DOM | https://github.com/jsdom/jsdom |
| @napi-rs/canvas | 1.2.1 | MIT（含平台二进制） | 五线谱文字测量（Canvas 后端） | https://github.com/napi-rs/canvas |
| @resvg/resvg-js | 2.6.2 | MPL-2.0（弱 copyleft，独立库调用） | 五线谱 SVG → 白底 PNG | https://github.com/RazrFalcon/resvg |
| verovio（npm WASM） | 6.4.1 | LGPL-3.0-only | **专业制谱排版引擎**：MusicXML → A4 分页 SVG | https://www.verovio.org / https://github.com/rism-digital/verovio |
| pdf-lib | 1.17.1 | MIT | PNG/JPEG → 整合 PDF（纯 JS，无原生依赖） | https://github.com/Hopding/pdf-lib |

> **随包附带的许可证全文**（位于 `licenses/` 目录）：
> - `licenses/LGPL-2.1-fluidsynth.txt` — libfluidsynth WASM 的 LGPL-2.1 全文
> - `licenses/LGPL-3.0.txt` — @breezystack/lamejs 的 LGPL-3.0 全文（其条款引用 GPLv3，GPLv3 全文见根目录 `LICENSE`）
> - `licenses/lamejs-LICENSE.txt` — @breezystack/lamejs 自带的 LAME 授权说明
>
> **MPL-2.0 兼容性**：@resvg/resvg-js 采用 MPL-2.0（文件级弱 copyleft）。FSF 确认 MPL-2.0 与 GPL 兼容（https://www.fsf.org/blogs/licensing/mpl-2.0-release ）：整体作品可按 GPL-3.0 分发，但 MPL 许可的文件本身仍保持 MPL 并须随附其源码/修改。本项目中它作为独立 npm 依赖调用，未修改其源码。
>
> **OFL 兼容性提示**：Bravura 字体采用 SIL OFL-1.1，FSF 将其列为"自由但与 GPL 不兼容"的许可证。本项目中字体仅作为独立资源随包分发并内嵌于生成的 SVG，并未与本项目代码链接成一个整体；但如果你要再分发含字体的产物，请自行确认 OFL 与你的分发方式相容，并遵守保留字体名条款。LGPL 组件按其许可证提供源码/可重新链接的义务，不因本项目采用 GPL 而免除。
>
> **Verovio 的使用方式（LGPL-3.0）**：本项目以 npm 包 `verovio` 的形式调用其 WebAssembly 构建，**未修改其源码**，属 LGPL 允许的动态调用/独立进程式使用。Verovio 由 RISM Digital Center 开发，采用 LGPL-3.0-only。若需其源码，见上方链接；分发本插件的二进制/打包产物时，须一并提供 LGPL 全文（见 `licenses/`），并保留其版权声明。Verovio 输出的 SVG 页脚默认带有 "engraved with Verovio" 署名，这是其默认行为，本项目未做移除。
>
> **制谱引擎的可替换性**：本项目同时保留内置 VexFlow 排版路径（`score` 工具的 `engine:'vexflow'`）。Verovio 以独立模块调用、接口清晰，用户可自行替换为其他符合 LGPL/GPL 的排版引擎（如 LilyPond GPL-3.0、MuseScore GPL-2.0）而不影响插件其余部分——这也是选择 LGPL 组件而非 GPL 组件的原因。

## 二、宿主运行时依赖（由 DSH 提供，不随包分发代码）

| 组件 | 实装版本 | 许可证 | 用途 |
|---|---|---|---|
| @deepseek-ai/dsh-tools | 0.2.2-rc.5 | MIT | `defineTool` 工具注册 |
| @deepseek-ai/schemastery | 3.19.0 | MIT | 插件 Config schema |
| @deepseek-ai/cordis | 4.1.0 | MIT | 插件上下文（`ctx`） |

## 三、参考与借鉴的开源项目

本项目的 MIDI 解析/写出、WAV 处理、渲染循环等模块的结构与实现思路，参考了以下项目（BSD-3-Clause）。相关文件（lib/smf.js、lib/wav.js、lib/render.js、lib/compose.js）在其基础上改写，并保留如下致谢：

- **dsh-midi-studio** — https://github.com/zeroa234/dsh-midi-studio
  作者 zeroa234，BSD-3-Clause。致谢：本项目的 SMF 解析（绝对 tick 缓冲排序）、WAV 读写/静音裁剪、FluidSynth WASM 离线渲染循环与合成器单例复用方案，参考自该项目的 `src/lib/{smf,wav,render,compose}.ts`。相应源码文件顶部保留了 BSD-3-Clause 版权头。

原始版权声明（BSD-3-Clause）：

> Copyright (c) 2026, zeroa234
> All rights reserved.
>
> Redistribution and use in source and binary forms, with or without
> modification, are permitted provided that the following conditions are met:
> 1. Redistributions of source code must retain the above copyright notice,
>    this list of conditions and the following disclaimer.
> 2. Redistributions in binary form must reproduce the above copyright notice,
>    this list of conditions and the following disclaimer in the documentation
>    and/or other materials provided with the distribution.
> 3. Neither the name of the copyright holder nor the names of its contributors
>    may be used to endorse or promote products derived from this software
>    without specific prior written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
> AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
> IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
> ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE
> LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
> CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
> SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
> INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
> CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
> ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
> POSSIBILITY OF SUCH DAMAGE.

## 四、音源（不随包分发，运行时按需从公开源下载）

| 音源 | 授权 | 来源 |
|---|---|---|
| GeneralUser GS (SF3) | 自定义宽松授权（[License v2.0](https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/main/documentation/LICENSE.txt)）：允许自由使用、修改与随软件项目提供（含商业）；作者要求不直链其下载文件；内含采样来源部分不确定，商业再分发请自行复核。SF3 为第三方转换/压缩版，授权链以原 License v2.0 为基础 | https://github.com/mrbumpy409/GeneralUser-GS ；SF3 文件来自 https://github.com/spessasus/SpessaSynth |
| FluidR3 GM (SF3) | Fluid (R3) SoundFont，原作者 Frank Wen，MIT / CC-BY-3.0（依上游，致谢 Frank Wen 与 fluid-soundfont 项目） | https://github.com/pianobooster/fluid-soundfont ；SF3 文件来自 https://github.com/spessasus/SpessaSynth |
| 中国笛 · 曲笛（Qudi (Raw).sf2，单音色） | **CC0 1.0 Universal** | https://github.com/NeoSoundFonts/pattingthestar-instruments （录制：pattingthestar；SF2 转换：Yingchun Soul） |
| 中国箫 · 北箫（Beixiao Looped.sf2，单音色） | **CC0 1.0 Universal** | 同上 |
| 口弦（Kouxian Raw.sf2，单音色） | **CC0 1.0 Universal** | 同上 |
| 二胡（erhu.sf2，单音色，本机转换生成） | 采样 **CC0 1.0 Universal**；衍生 SF2 授权继承 CC0 | https://github.com/sfzinstruments/aliexpress-erhu （SFZ+WAV 原始采样）；本插件在本机转换为 SF2 并修正 origPitch |

> 上述三个 `cn-*` 音源与二胡均为**单音色 SF2**（整个库只有一件乐器），不能当通用主音源；须用 `multitrack` 工具按通道分组、各组指定自己的音源分轨渲染后混音。

> **构建 / 验证工具的授权说明**：`erhu.sf2` 由 CC0 的 SFZ+WAV 采样在本机转换生成（并修正采样根音 origPitch）。转换/验证阶段可能用到 **Polyphone 2.7.3（GPL-3.0-or-later）** 与 **sf2utils（LGPL-3.0-or-later）**，它们**仅在本机作为独立构建/验证工具运行，不随插件分发、不与输出的 SF2 数据链接**，其 copyleft 不传染输出数据文件。FluidSynth / js-synthesizer 亦仅用于验证。CC0 采样允许自由使用、修改、再分发（含商业），无署名义务。`erhu.sf2` 仅存在于用户本机缓存，不随插件包分发。

> **关于 Arachno SoundFont**：该音源为作者 Maxime Abbey 提供的免费软件，官方文档声明"主要用于私人、非商业用途"，且部分采样来自其他作者、授权不明，**不是可自由再分发的自由许可证**。本项目**不提供其下载链接、不随包分发**；如需使用，请用户自行获取并自行确认授权。

## 五、可选工具 ffmpeg（不随包分发）

ffmpeg 静态二进制为 **GPL-3.0-or-later** 构建，本项目**不随包分发**它；仅在用户显式允许时，在运行时从 https://www.gyan.dev/ffmpeg/builds/ 下载到用户本机缓存目录，并以独立子进程调用。即使本项目整体采用 GPL-3.0-or-later，也不改变 ffmpeg 自身的独立授权。若用户拒绝下载或网络不可用，转码自动回退到上表中的纯 MIT/LGPL WASM 编码器，功能不受影响。

---

说明：以上许可证信息于 2026-11-30 通过 npm registry 元数据、`npm ls`、各项目官方页面核对。传递依赖的完整清单可用 `npm ls --all` 查看。如需重新分发本项目，请自行复核你所分发版本的上游许可证与版本。
