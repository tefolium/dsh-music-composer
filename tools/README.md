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
