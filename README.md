# dsh-music-composer

音乐生成插件（DeepSeek Harness）：需求 → 乐谱 → MIDI → WAV → FLAC/MP3/OGG，并导出按音色分行的五线谱。

> **作者 / Author：** 双海诗音 in 大肥鱼
>
> **模型 / Model：** Hy4-flash（本插件由 Tencent Hunyuan Hy / hy4flash-free 模型编写）

## 安装

仓库即标准 DSH bundle。克隆后安装：

```
dsh plugin --profile <你的profile> add <本目录绝对路径>
```

重启 Harness，新会话工具列表出现 `_dsh_external_dsh_music_composer_*` 五个工具。

## 工具

- `_dsh_external_dsh_music_composer_compose` — 乐谱 → .mid
- `_dsh_external_dsh_music_composer_render` — .mid → .wav → flac/mp3/ogg
- `_dsh_external_dsh_music_composer_score` — 乐谱 → 分音色五线谱 SVG
- `_dsh_external_dsh_music_composer_soundfont` — 音源列举/下载
- `_dsh_external_dsh_music_composer_ffmpeg` — 可选 ffmpeg 状态/安装

## 配置（profile cordis.patch.yml 或预设）

```yaml
- id: dsh-music-composer
  name: '@local/dsh-music-composer'
  config:
    soundfontDir: 'D:\soundfonts'
    defaultGain: 0.5
    defaultSoundfont: generaluser-gs
```

## 依赖

FluidSynth 以 WASM 随 npm 依赖分发，目标机无需安装引擎/Python。音源与 ffmpeg 均按需下载、不随包分发。

## 许可证

**GPL-3.0-or-later**——取依赖链中要求最高的协议，以满足所有上游依赖。完整声明见 `THIRD_PARTY_NOTICES.md`，许可证全文见 `LICENSE`。

参考项目：zeroa234/dsh-midi-studio（BSD-3-Clause），详见 THIRD_PARTY_NOTICES.md 第三节。
