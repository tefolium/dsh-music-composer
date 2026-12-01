# tools/

构建期辅助脚本。**不参与插件运行**，只在需要复现某个产物时手动执行。

## build-erhu-sf2.py

从 CC0 二胡采样构建 SF2 音源（`erhu.sf2`）。

仓库不随包分发二胡采样（体积大、版权归属独立），所以这里给的是**复现步骤**而不是产物。

```bash
python tools/build-erhu-sf2.py \
  --src path/to/Samples/sus \
  --out erhu.sf2 \
  --pitch-offset -12
```

- 采样命名约定：`erhu_<音名><八度>_sus_rr<循环号>.wav`（如 `erhu_a4_sus_rr1.wav`）
- `--pitch-offset -12`：某些采样包实际音高比文件名标注低八度，用它修正 `shdr.origPitch`；按文件名原样则省略
- 输出放哪：插件默认从 `~/.dsh-music-composer/soundfonts/` 读音源，放进去即可被 `soundfont` 工具识别

**许可证**：本脚本为 dsh-music-composer 自写代码（GPL-3.0-or-later）。SF2 格式由 Creative Technology / E-mu Systems 公开，脚本只是按结构写出原始字节，未包含任何第三方实现代码。

**采样本身**：仓库不包含。请自行获取 CC0 授权的二胡采样；CC0 表示作者放弃全部权利，但使用前仍建议核对来源页面的具体说明。

---

## 踩过的坑（别重踩）

这些是我们做 `erhu.sf2` 时真实撞过的墙。脚本已经绕开了，但你自己写 SF2 生成器时值得知道：

### 1. 名字字段是 **20 字节**，不是 16

SF2 规范里 `phdr` / `inst` / `shdr` 的名字字段都是 20 字节定长 ASCII（不足补 `\0`）。

我们一开始按 16 字节写，FluidSynth 直接报：

```
Preset bag chunk size mismatch
Couldn't parse presets
```

**症状**：文件能打开、不报语法错，但预设列表是空的。

### 2. `pdta` 的九个子块一个都不能少

顺序固定，且**每个块都要有 EOS 终结记录**：

```
phdr → pbag → pmod → pgen → inst → ibag → imod → igen → shdr
```

特别容易漏 `shdr`（采样头）。漏了它，FluidSynth 会说"解析不了预设"，而不是"缺采样"——错误信息会把你往错方向带。

### 3. Generator 的编号别记错

- `pgen` 里把 preset 连到 instrument：**41**（instrument）
- `igen` 里把 instrument 连到 sample：**53**（sampleID）
- 键盘范围是 **43**（keyRange），不是 41

我们曾经把 53 写成 41，结果每个预设都指向同一个采样。

### 4. `ibag` / `pbag` 的索引必须**累积**

不是每个 zone 都写 `(0,0)`，而是第 i 个 zone 的 bag 索引是前面所有 zone 的 generator 数量之和。写错的表现是音色错位或部分采样静音。

### 5. `shdr` 每条 46 字节，最后再加一条全零的 EOS

字段布局（别按直觉排）：

| 偏移 | 内容 |
|---|---|
| 0–19 | 采样名（20 字节 ASCII） |
| 20–23 | start（采样帧起点） |
| 24–27 | end（采样帧终点） |
| 28–31 | startLoop |
| 32–35 | endLoop |
| 36–39 | sampleRate |
| 40 | originalPitch（MIDI 音高） |
| 41 | pitchCorrection（音分，有符号） |
| 42–43 | sampleLink |
| 44–45 | sampleType（1 = mono） |

### 6. 音高：采样实际音高可能比文件名低八度

这是我们踩得最久的一个。按文件名写 `origPitch`，结果整轨低了一个八度（FFT 测得频率比 0.50）。

用 `--pitch-offset -12` 修正。**验证方法**：拿已知音高的采样渲染出来做频谱分析，确认基频与预期一致（我们最后测到比值 1.00 才算过）。

### 7. 排查顺序

真出问题时按这个顺序查，能少走弯路：

1. 用 `sf2` 解析器（或插件的 `instruments` 工具）看能不能列出预设 → 查名字字段宽度、`pdta` 完整性
2. 能列出但没声音 → 查 generator 编号、bag 索引
3. 有声音但音高不对 → 查 `origPitch`、`sampleRate`
4. 只有部分键有声 → 查 `igen` 的 sampleID 与 `shdr` 条数是否对得上
