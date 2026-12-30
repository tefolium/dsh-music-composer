# dsh-music-composer

音乐生成插件（DeepSeek Harness）：需求 → 乐谱 → MIDI → WAV → FLAC/MP3/OGG，并排成可直接打印的 A4 总谱 PDF。

> **作者 / Author：** 双海诗音 in 大肥鱼
>
> **模型 / Model：** 四个模型接力写成 ——
> - 基本架构：Tencent Hunyuan Hy / **hy4flash-free**
> - 0.3 – 0.4：**hy4std**
> - 0.5 – 0.9.7：DeepSeek / **deepseek-v4.1-flash**
> - 0.9.8：Minimax / **minimax-m4**、DeepSeek / **deepseek-v4.1-flash**
> - 0.9.9：workbuddy / **hy4flash-free**、DeepSeek / **deepseek-v4.1-flash**
> - 0.9.10：DeepSeek / **deepseek-v4.1-flash**
> - 0.9.11：DeepSeek / **deepseek-v4.1-flash**
> - 0.9.12：DeepSeek / **deepseek-v4.1-flash**
> - 0.9.13：DeepSeek / **deepseek-v4.1-flash**
> - 0.9.14：DeepSeek / **deepseek-v4.1-flash**
> - 0.9.15：DeepSeek / **deepseek-v4.1-flash**
> - 0.9.16：DeepSeek / **deepseek-v4.1-flash**
> - 0.9.17：DeepSeek / **deepseek-v4.1-flash**
> - 0.9.18：DeepSeek / **deepseek-v4.1-flash**
>
> **版本 / Version：** 0.9.18

## 0.9.18 变更

- **兼容 DSH 0.4.0-rc.2**：`engines.dsh` 放宽为 `>=0.2.2-rc.5 <0.5.0-0`（`<0.4.0-0` 会拒绝 0.4.x）。已在 0.4.0-rc.2 实测：10 个 `_dsh_external_dsh_music_composer_*` 工具正常注册，`instruments` / `compose` / `score` / `render` 全链路可用。按官方 0.3.0-rc.1 → 0.4.0-rc.2 升级指南逐条核对，本插件用到的工具注册、settings.section 插槽、Cordis 服务键均无变更。
- **依赖更新**：`@deepseek-ai/dsh-tools` 0.0.1-rc.1 → **0.4.0-rc.2**、`@deepseek-ai/cordis` 4.1.0 → **4.3.0**、`@deepseek-ai/schemastery` 3.19.0 → **3.21.0**、`jsdom` 31.0.1 → **31.3.0**、`@audio/encode-flac` 1.4.3 → **1.4.4**、`@audio/encode-ogg` 1.3.1 → **1.3.2**；`package.json` 范围与 `package-lock.json` 同步。
- 回归：`t0–t13` 全绿、`t14-qudi-gain` 19/19、`t15-jianpu` 38/38。

## 0.9.17 变更

- **开工前先问要不要省 token**：`compose` 的开工确认由三项改为四项——④「要不要省 token（用简谱写，不走 compose）」。**一分钟内没回应就默认用 `compose`**；只有用户明确说要省词元/token/币、且没有要求逐音力度（或精细时值、连音线等简谱表达不了的细节）时，才改用 `jianpu` 工具。
- **简谱模式给的谱子是简谱**：用 `jianpu` 生成时，回复里给用户看的谱子也写成简谱（不以五线谱/JSON 代替）。
- `jianpu` 工具描述同步写入这两条使用条件（何时用、什么时候不要用）。

## 0.9.16 变更

- **`jianpu` 支持鼓轨**：一行 `Drums|!drum: 36 0 38 0 | ...`——数字直接是 MIDI 打击乐音高（36 底鼓、38 军鼓、42 闭镲、49 吊镲…，0 休止），时值规则与旋律行相同（`_` 减半、`.` 附点、`-` 延长），自动走通道 9（`is_drum`）。这样「非鼓用简谱 + 鼓也写在同一个简谱里」，一份 MIDI 搞定。
- 音符层面与 `compose` 完全等价：同一段旋律用 `compose` 的 tracks JSON 和 `jianpu` 各生成一次，MIDI **逐字节相同**（实测 113 B vs 113 B，`identical: true`）。

## 0.9.15 变更

- 修 `jianpu` 工具描述里两句绕口/自相矛盾的话（鼓轨 `is_drum` 不支持，改用 `compose`）。无功能改动。

## 0.9.14 变更

- **新增 `jianpu` 工具：简谱 → MIDI**（省 token 的写法）——同样的 24 个音，compose 的 tracks JSON 要 774 字节，简谱只要 59 字节（**7.6%**）；上千音符的曲子不用再担心撞单次工具调用的输出上限。每行一条声部：`声部名|program: 简谱`。简谱语法：`1-7` 唱名（1=调号主音，中音区；C 调时 1=C4=60）、`0` 休止、`#4`/`b7` 升降、`'`/`,` 高/低八度（可叠）、默认四分音符、`_` 每条减半（`1_`=八分、`1__`=十六分）、`.` 附点、`-` 延长一拍、`[1 3 5]` 和弦、`|` 小节线。`key` 指定调号（C/G/D/F/Bb…），`time_signature` 写进 MIDI（FF 58），照常 `render` / `score`。
- 例：`Piano|0: 1 2 3 5 | 6 - 5 - |`；`Bass|32: 1, - 5, - | 1, - - - |`。

## 0.9.13 变更

- **清理 0.9.9 审计遗留的建议项**（文档 / 错误信息 / 发布物）：
  - `score` 的 `pdf_path` 描述改准：midi_path 模式缺省=同目录同名 PDF，tracks 模式三选一（`pdf_path`/`svg_path`/`png_path`）至少给一个。
  - `render` 的 `soundfont` / `gain` 描述不再写死默认值——实际跟设置里的 `defaultSoundfont` / `defaultGain` 走。
  - `compose` 的 `time_signature` 现在自己做分子/分母校验，错误信息与 `score` 一致且可操作。
  - `spec_path` 坏 JSON 的报错带上文件路径。
  - 文档：`score` 的默认交付物从「SVG」改为「整合 PDF」（README、DETAIL 流程图与说明）；`spec_path` 补上 `conductor` / `tempos` / `tracks[].channel` 三个字段，并注明 `conductor:false` 也不会写拍号 FF 58；写明 `compose` 只能写**一个**拍号（多拍号要手写 MIDI）。
  - README 的「同小节复调压平 N 处」补上另一条实际提示「N 处重叠超出 6 个 voice 上限，已压平」。
  - `package-lock.json` 版本从 0.9.5 对齐到当前；删除 `assets/icon-180.png`（未入包、无引用）。
  - DETAIL 复拍子列举补上 6/4、8/8。

## 0.9.12 变更

- **曲笛（`cn-qudi` / `Qudi_Raw.sf2`）强度上限 0.5**：曲笛采样整体响度偏大，gain 过高会明显不协调。现在两条路径都受限：`multitrack` 里曲笛组的 `gain` 缺省 0.5、显式传 > 0.5 直接报错（`分组「曲笛」的 gain=0.8 超过曲笛强度上限 0.5`）；`render` 用 `cn-qudi` 音源时总增益缺省也按 0.5、显式 > 0.5 同样报错。
- **其它音源不受影响**：`multitrack` 组 `gain` 仍缺省 1、`render` 仍用设置里的 `defaultGain`（缺省 0.5），北箫/口弦/二胡/GM 音源均不限制。
- 判定按音源身份（`cn-qudi` id 或文件名含 `qudi`），不按分组名——把 GM 音源叫「曲笛」不会被误限。

## 0.9.11 变更

- **适配 DSH 0.3.x（含 0.3.0-rc.1）**：补上 `engines.dsh: ">=0.2.2-rc.5 <0.4.0-0"` 与 `engines.node: ">=24.22.3"`。此前两个字段都缺失，兼容性门禁只能靠 `peerDependencies` 的 `*` 兜底放行——现在由 `engines.dsh` 单独声明口径。
- **0.3.0-rc.1 实测通过**：工具注册（9 个 `_dsh_external_dsh_music_composer_*`）、`instruments`/`compose`/`score`/`render` 全链路、设置页 `settings.section` 插槽、`cordis.patch.yml` 的 `insert` 行均正常；`defineTool` + `ctx.tools.register` + `ctx.effect` 在 Cordis 4 下未需改动。
- 兼容性说明见下方「兼容性」一节。

## 0.9.10 变更

- **连桁（beam）**：Verovio 不会自动分束（`autoBeam` 是 Unsupported 选项），现在按拍组显式写 `<beam>`——同 voice、连续、整音同拍组、组内 ≥2 音、不跨小节、休止断开、级别相同才连。6/8 每 1.5 拍一组、4/4 每拍一组、5/8 按 3+2、7/8 按 2+2+3。`beam: false` 可关。
- **符值碎片修复**：量化阈值从固定 `1e-2` 改成半个网格（`QGRID/2`）。`dur=0.45` 以前被截成「附点十六分 + 三十二分休止」，现在按 0.5 拍写；六茶记页数 **69 → 47**、三十二分音符 806 → 24、连桁覆盖率大幅提升。
- **量级护栏**：`beat`/`dur` 传到 `1e7` 这类值会让小节表按 horizon 线性膨胀（V8 直接 abort，`try/catch` 抓不住）。现在演奏长度 > 1e5 拍、小节数 > 5 万直接报错；`compose` 对负 beat / 非正 dur / pitch 越界 / 超过 SMF 4 字节 tick 上限的输入报错，不再静默夹值。
- **拍号去重修复**：`A → B → 回到 A` 时最后的 A 以前会被静默丢弃（整段后半错成 B），现在按「当前段拍号」比较。
- **精确换拍**：`score` 新增 `exact_time_signature: true`——换拍号点不在小节线时按精确位置截短前一小节（隐藏那条假小节线、该小节不计号），而不是对齐到下一小节线。缺省仍是对齐（更稳）。
- **不再静默的错误**：未配对的 `noteOn` 现在会提示（以前静默丢音）；乐章起点不在小节线上会提示小节线会偏移；VexFlow 备选引擎遇到多拍号不再既说「按各段拍号排版」又说「只按 4/4」。
- 文档修正：`bpm` 在 `midi_path` 无 tempo 时缺省是 **120**（不是 100）；`3/4` 的整小节休止是附点二分、`2/4` 是二分（只有 4/4 是全休止）；DETAIL 的「钢琴大谱表」只对 VexFlow 引擎成立。

## 0.9.9 变更

- **voice 上限 4 → 6**：Verovio 实测 12/16 个 voice 也能正常排版，「4」是自定策略而非格式限制；提到 6 覆盖常见的多声部/踏板叠音，真撞上限请拆轨。
- **`compose` 支持大曲子**：新增 `spec_path`（读 `{bpm, title, timeSignature?, tpq?, tracks}` JSON，与 `tracks` 二选一），上千音符不再撞单次工具调用的输出上限；`compose` 现在会把拍号写进 MIDI（FF 58，缺省 4/4，`time_signature` 可指定），`compose → score(midi_path)` 往返不再丢拍号。
- **补掉四个「不报错就走错」的洞**：空 `tracks` 报错（不再写空 MIDI 并覆盖源文件）；`midi_path` 已存在且非空默认拒绝覆盖（`overwrite: true` 才覆盖）；无拍号 / 非法拍号的提示不再静默、也不再给假信息（判据从 `smfTimeSignatureCount` 换成 `smfTimeSignatures() → {list, bad}`）；`spec_path` 的坏 JSON 当场报错。
- **拍组切分**：6/8、9/8、12/8、5/4、7/8 等按拍组切分符值，长音不再横跨拍组边界（6/8 每 1.5 拍一组）；复拍子/不规则拍的整小节休止改用 measure rest。4/4、3/4、2/4 输出**逐字节不变**。
- **MIDI 中途换拍号**：按各段实际拍号排版（拍号 → 小节表），`<time>` 在该换的那一小节写出；换拍号点对齐到小节线，偏移会提示。单拍号输出逐字节不变。
- 已知限制（0.9.9 当时）：连桁（beam）仍未画（Verovio 不自动分束）；任意 tick 的精确换拍（拆小节 + 隐藏假小节线）留待后续。**这两项在 0.9.10 已实现**。

## 0.9.8 变更

- **真多声部（`<backup>` + `<voice>`）**：同一轨内重叠的音不再压平成单声部，而是分到不同 voice（最多 4 个，voice 1 符干朝上、其余朝下；副声部的空档用 `<forward>` 不画休止）。长音不再被同小节后起音截短。六茶记 9 条声部里 7 条用到多声部，「同小节复调压平」从 168 处降到 0（只剩超出 4 个 voice 上限的部分会提示）。
- **拍号不再固定 4/4**：支持 3/4、6/8、2/4、5/4、7/8、12/8 等任意拍号。`score` 的 `midi_path` 模式自动读 MIDI 里的拍号（FF 58），`tracks` 模式可用 `time_signature: "3/4"` 显式指定，缺省 4/4。
- MIDI 中途换拍号在 0.9.8 暂不支持（0.9.9 起支持）：检测到多处合法拍号事件时提醒「按其中第一个合法拍号排版」。
- VexFlow 备选引擎（`engine:'vexflow'`）仍固定 4/4，选它时会提示。
- 修 tie 跨 voice 悬空：多声部下 tie 配对按 lane 隔离，孤立 stop / 未闭合 start / 空 `<g class="tie">` 均为 0。
- **页数 68 → 69**：第一乐章有 5 个小节从「压平截短」变成「真正分层」，内容变多所以多一页；其余五乐章页数不变。属排版变化的代价，不是回归。

## 0.9.7 变更

- **谱号按「加线根数」选，不再按平均音高**：常规高/低音谱号最多容忍 2 根加线；超过才考虑中音/次中音谱号，并在四个候选里取加线最少的一个。笙 48-71 从高音谱号（4 根下加线、最低音离下一行只剩 1.5 mm）改为中音谱号（1 下 1 上、净空 6.9 mm）；埙/箫、二胡、圆号仍用高音谱号；长号/低音用低音谱号。
- 全篇谱表行距恢复单一值（旧规则在笙那一处被 Verovio 撑开 0.33 格）。
- 页数仍 68，符值、连音、小节数不变。

## 0.9.6 变更

- **符值（`<type>`/`<dot>`）与 `<duration>` 严格一致**：任意时长先量化到 1/8 拍，再拆成可写的标准附点符值，必要时用 tie 连接（1.25 = 四分 + 十六分，1.75 = 双附点四分）；休止符同样拆分。此前 56.9% 的 `<note>` 符值与实际时值不符，小节数不出拍子。
- **同小节复调截短不再画错位连音线**：长音被同小节后起音截短时，取消该段 tieStart 与下一段的 stop；压平处数和取消弧数写进 `score` 输出提示。
- **warnings 全部透传**：跨乐章边界截断、乐章区间间隙/重叠、复调压平、空乐章跳过都会出现在 `score` 结果里；每页的 `movement` 也保留。
- **多乐章逐乐章分页 + 全曲页码重编**：每个乐章强制另起一页；乐章首页不印页码（书籍章首页惯例），所以纸面页码会跳号。
- **符值修正后小节变宽，页数会增加**：六茶记 59 → 68 页。这是排版更正确的代价，不是回归。
- 修复 `4.000001` 这类浮点噪声产生的 1 division 幻影音；多乐章切片容忍 null 轨；`fromBeat` 必须是有限数字。

## 0.9.5 变更

- **谱面文字语言按操作系统语言决定**：中文系统用中文乐器名与曲名，其它系统自动用英文/拼音（Piano / Drums / Erhu / Untitled），不再依赖中文字体
- 判定链：`LC_ALL` → `LC_MESSAGES` → `LANG` → `LANGUAGE`（全空时用 `Intl.DateTimeFormat().resolvedOptions().locale`）；只有中文分支才做一次字形实测
- 新增设置项 `scoreTextLang: auto | zh | en`，可显式覆盖
- VexFlow 备选路径的速度/调号标注也随语言切换（`M.M. = 84` / `Key: C`）

## 0.9.4 变更

- `score` 的 `bpm` 参数说明改为 `M.M.=N`（Maelzel 节拍器记号），与谱面实际渲染一致——此前写 `♩=N`，但 sans-serif 没有该字形

## 0.9.3 变更

- `tools/build-erhu-sf2.py` 明确**适用前提**：只有手上已有那套 CC0 二胡采样时才用得上；脚本不下载、不包含采样
- 运行时打印前置说明（`--quiet` 可关），结尾提示 SF2 应放进 `~/.dsh-music-composer/soundfonts/`
- 修 Windows 控制台中文乱码：stdout/stderr 切 UTF-8
- `tools/README.md` 新增「什么时候用得上」小节

## 0.9.2 变更

- `tools/README.md` 补上**踩过的坑**：SF2 名字字段 20 字节、`pdta` 九子块与 EOS、generator 编号（41/43/53）、bag 累积索引、`shdr` 字段布局、音高八度补偿与排查顺序
- 供自行转换音源的人少走弯路

## 0.9.1 变更

- 新增 `tools/build-erhu-sf2.py`：从 CC0 二胡采样复现 `erhu.sf2`（参数化、支持 8/16/24/32-bit 与多声道 WAV）。采样不随包分发，这里给的是复现步骤。

## 0.9.0 变更

- **制谱改用 Verovio 排版引擎**（LGPL-3.0，WASM）：MusicXML → A4 分页 SVG，印刷级排版
- 新增 `lib/musicxml.js`：tracks → MusicXML（本插件自写）
- `score` **默认只输出整合 PDF**，单独 SVG/PNG 需显式指定
- 保留 VexFlow 路径（`engine:'vexflow'`）作为可替换备选
- `compose` 内置任务表：判断不了的三项一次问完（制谱／其它格式／乐章画面），1 分钟无回应按默认（midi+wav、不制谱）
- 乐章画面 = 人格插件对各乐章的印象（第一人称文字，写进回复）

## 0.8.0 变更

- 排版不再自写：接入 Verovio 做 MusicXML → A4 分页 SVG
- 新增 `lib/verovio-render.js` 适配层；`smuflTextFont:'embedded'` 让字形转 path，摆脱系统音乐字体依赖
- 新增依赖 `verovio@6.4.1`（LGPL-3.0）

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

重启 Harness，新会话工具列表出现 `_dsh_external_dsh_music_composer_*` 十个工具。

## 兼容性

| 项 | 声明 | 说明 |
|---|---|---|
| `engines.dsh` | `>=0.2.2-rc.5 <0.5.0-0` | 兼容 0.2.2 起的 0.2/0.3/0.4 线；已在 **0.4.0-rc.2** 实测 |
| `engines.node` | `>=24.22.3` | 0.3.0 起的 Node 基线（DSH 0.3.0 要求 24.22.3 / 26.13.1） |
| `peerDependencies` | `@deepseek-ai/cordis`、`dsh-tools`、`schemastery` 均为 `*` | DSH 子包的 npm `latest` 标签是冻结值，写死区间反而会在版本切换时误伤；版本门禁交给 `engines.dsh` 单独决定 |

DSH 的插件兼容性门禁（`dsh-app-boot` 的 `evaluatePluginCompatibility`）规则是：**有 `engines.dsh` 就只看它**，没有时才退化看 `peerDependencies` 里 `@deepseek-ai/dsh*` 的范围。本插件从 0.9.11 起显式声明，不再依赖 `*` 兜底。

0.3.0 与 0.4.0 的关键开发者变更里，与本插件相关的都已核对：工具扩展接口（Native/PTC 注册表）、Cordis 4（`ctx.effect`、`ctx.emit` 聚合抛错）、前端插件包加载形态、`settings.section` 插槽——`lib/` 与 `lib/client.js` 均未需要改动。

## 工具

- `_dsh_external_dsh_music_composer_instruments` — 查当前音源的真实音色号（写谱前必查）
- `_dsh_external_dsh_music_composer_compose` — 乐谱 → .mid
- `_dsh_external_dsh_music_composer_jianpu` — 简谱（数字谱）→ .mid（省 token；每行 `声部名|program: 简谱`）
- `_dsh_external_dsh_music_composer_render` — .mid → .wav → flac/mp3/ogg
- `_dsh_external_dsh_music_composer_score` — 乐谱 → 分音色五线谱（默认整合 PDF；可另出 svg/png）
- `_dsh_external_dsh_music_composer_soundfont` — 音源列举/下载
- `_dsh_external_dsh_music_composer_multitrack` — 单音色音源分轨渲染后混音（中国笛箫等专用音源）
- `_dsh_external_dsh_music_composer_finish` — 汇总交付物：提交文件卡片 + 输出文件夹 + 询问清理
- `_dsh_external_dsh_music_composer_pdf` — PNG/JPEG 或目录 → 整合 PDF
- `_dsh_external_dsh_music_composer_ffmpeg` — 可选 ffmpeg 状态/安装

## 配置（插件设置页，或 profile cordis.patch.yml）

| 配置项 | 默认 | 说明 |
|---|---|---|
| `defaultSoundfont` | `generaluser-gs` | 音源：`generaluser-gs` / `fluid-r3` / `auto`（优先挑缓存中的 GM 多音色音源，绝不误选单音色）/ 自定义 .sf2/.sf3 绝对路径。**单音色音源（曲笛/北箫/口弦/二胡）不能设为主音源**，须用 `multitrack` 分组指定。 |
| `soundfontDir` | `~/.dsh-music-composer/soundfonts` | 音源缓存目录 |
| `defaultGain` | `0.5` | 渲染总增益 0-2；曲笛（`cn-qudi`）不受此设置抬高，固定 0.5 上限 |
| `ffmpegPath` | 空 | ffmpeg 可执行文件路径。留空自动探测 PATH 与缓存目录；ffmpeg 不在默认位置时填这里。 |
| `scoreTextLang` | `auto` | 谱面文字语言：`auto`（按操作系统语言）/ `zh`（强制中文）/ `en`（强制英文/拼音）。 |

五个字段均为 `.volatile()`：可在**设置页**直接修改并即时生效（不重启插件），也可写进 profile 配置：

```yaml
- id: dsh-music-composer
  name: '@local/dsh-music-composer'
  config:
    soundfontDir: 'D:\soundfonts'
    defaultGain: 0.5
    defaultSoundfont: generaluser-gs
    ffmpegPath: 'D:\tools\ffmpeg\bin\ffmpeg.exe'
    scoreTextLang: auto
```

## 依赖

FluidSynth 以 WASM 随 npm 依赖分发，目标机无需安装引擎/Python。音源与 ffmpeg 均按需下载、不随包分发。

## 大曲子：用 `spec_path` 或自己写 MIDI

`compose` 的参数要内联每个音符，上千音符会撞单次工具调用的输出上限（实测 1410 音符的 pretty JSON 约 4.3 万 token；8k/16k/32k 输出分别只能装约 263/526/1053 个音符，再多就会中途截断、JSON 不合法、整份重发）。超过这个量请任选一条：

1. **`spec_path`（推荐）**：把 `{bpm, title, timeSignature?, tpq?, tracks}` 写成 JSON 文件，`compose` 传 `spec_path` 读它，调用参数几乎不占 token。`timeSignature` 必须是对象 `{numerator, denominator}`（如 `{"numerator":3,"denominator":4}`），不是 `"3/4"` 字符串——字符串是工具参数 `time_signature` 的写法。后续 `render` / `score` / `multitrack` 都接受 `midi_path`（`finish` 只收 `output_dir`）。
2. **自己写 MIDI**：用脚本直接生成标准 MIDI，再走 `render(midi_path)` / `score(midi_path)`。没有工具强制要 `tracks`。
3. **写简谱**：用 `jianpu` 工具，每行 `声部名|program: 简谱`，一个音只要两三个字符（24 个音 59 字节 vs compose JSON 774 字节）。鼓轨写 `Drums|!drum: 36 0 38 0 | ...`。语法见 0.9.14 / 0.9.16 变更。

自己写 MIDI 时有三条约定，否则谱面会静默走错：

- **必须写拍号事件 FF 58**（`ff 58 04 nn dd cc bb`）。没有它 `score` 会按 4/4 排版（现在会提示，不再静默）。
- **鼓轨用通道 9，其余每个声部一个独立通道**。`smfToTracks` 按通道聚合；通道合并会丢声部区分，声部名也可能取到 tempo 轨的名字。
- **每个音符要成对的 noteOn/noteOff**。跨小节长音由谱面自动拆段并画 tie，不用自己拆。

`compose` 现在会把拍号写进 MIDI（缺省 4/4，可用 `time_signature: "3/4"` 指定），所以 `compose → score(midi_path)` 往返不会再把拍号丢掉。`compose` 的目标 `.mid` 已存在且非空时默认拒绝覆盖，确认要覆盖请传 `overwrite: true`。`compose` 只能写**一个**拍号（全曲统一）；要中途换拍号请自己写 MIDI 再走 `score(midi_path)`。`spec_path` 的 JSON 还接受 `conductor: false`（不写指挥轨，此时也不写拍号 FF 58）、`tempos`（多段速度）与每轨 `channel`（显式指定通道）。

## 拍组（复拍子怎么切符值）

复拍子与不规则拍会按拍组切分符值，长音不会被写成一个横跨拍组的音符：

| 拍号 | 拍组边界（小节内，单位＝四分音符） |
|---|---|
| 6/8 / 9/8 / 12/8 | 每 1.5 拍：6/8=[1.5]、9/8=[1.5,3]、12/8=[1.5,3,4.5] |
| 6/4 | [3] |
| 5/4 | [3] |
| 7/8 | [1,2] |
| 8/8 | [1.5,3]（3+3+2 的八分分组） |
| 10/8、11/8、13/8 等 | 按 3+3+… 分组的默认切法（见实现里的 `IRREGULAR_GROUPS`） |
| 4/4 / 3/4 / 2/4 / 3/8 / 3/2 | 不切（现有符值本来就合规） |

两条例外：**鼓轨不按拍组切**（鼓没有 tie，切了只会把击点画短）；**连桁（beam）** 由 0.9.10 起按拍组显式写 `<beam>`（`beam: false` 可关）。复拍子/不规则拍的整小节休止改用 measure rest（`<rest measure="yes"/>`）；4/4 仍是全休止，3/4 是附点二分、2/4 是二分（符值本来就合规，只是术语别混）。

## 已知限制

诚实列出来，免得你以为是 bug：

- **同轨复调超过 6 个 voice 的部分仍被压平**：超过上限的重叠会挤回 voice 1，`score` 输出会报「N 处重叠超出 6 个 voice 上限，已压平」/「同小节复调压平 N 处」。真遇到这种情况正确做法是拆轨（每声部独立通道），不是继续加 voice。
- **跨乐章边界的长音会被截断**：各乐章单独排版，长音不跨乐章接续；被截断的音数与拍数写进 `score` 提示。
- **乐章首页不印页码**：沿用书籍章首页惯例，纸面页码会跳号（6 → 无号 → 8）；其余页按全曲统一编号。
- **钢琴不合并大谱表**：每轨一条谱表，钢琴的高低声部会分两条。
- **MIDI 中途换拍号的支持边界**：按各段实际拍号排版；换拍号点**缺省**对齐到小节线（更稳，会提示偏移），要按精确位置截短请传 `exact_time_signature: true`。精确模式下前一小节不计号、谱面隐藏那条假小节线（MusicXML 的 `implicit="yes"` 在 Verovio 里不生效，真正藏线靠 `<bar-style>none</bar-style>`）。
- **VexFlow 备选引擎只支持 4/4**：要用非 4/4 拍号或多拍号请走默认的 verovio 引擎。
- **连桁按拍组连**：4/4 每拍一组、复拍子每 1.5 拍一组；**只连同级别**（八分/十六分/三十二分不混连，级别变化处断开），所以十六分可能只覆盖一部分。`beam: false` 可整份关掉（**仅默认 Verovio 引擎**；VexFlow 备选引擎自己会连桁，不受这个参数控制）。
- **强制 `scoreTextLang: zh` 但本机无中文字体**：谱面文字会是方块（`auto` 不会走到这条路）。
- **中文曲名在非中文系统会显示 `Untitled`**：给 `title` 一个英文/拼音名即可避免。

## 致谢 / Acknowledgements

这个插件不是凭空长出来的。它站在下面这些人和项目的肩上——**其中每一个都是别人的作品**，我们只是调用、适配、或者照着它们的文档学：

**排版与制谱**

- **[Verovio](https://www.verovio.org/)**（RISM Digital Center，**LGPL-3.0**）— A4 分页排版的真正功臣。我们只做 tracks → MusicXML 的转换，排版是它的。
- **[VexFlow](https://github.com/vexflow/vexflow)**（Mohit Muthanna Cheppudira 等，**MIT**）— 早期版本的谱面渲染，现作为可替换备选保留。
- **MusicXML 格式规范**（W3C Music Notation Community Group）— 公开规范，我们照着它生成 XML。

**音频**

- **[FluidSynth](https://github.com/FluidSynth/fluidsynth)**（**LGPL-2.1**）与 **[js-synthesizer](https://github.com/jet2jet/js-synthesizer)**（**BSD-3-Clause**）— MIDI → 音频的合成引擎，以 WASM 内嵌。
- **lamejs**（LGPL-3.0，Alex Zhukov / zhuker）、**@audio/encode-ogg**、**@audio/encode-flac**（MIT）— 三种有损/无损编码。

**PDF 与栅格化**

- **[pdf-lib](https://github.com/Hopding/pdf-lib)**（Andrew Dillon，**MIT**）— PNG → 整合 PDF。
- **[@resvg/resvg-js](https://github.com/RazrFalcon/resvg)**（**MPL-2.0**）— SVG → PNG。
- **jsdom**、**@napi-rs/canvas**（**MIT**）— 让 VexFlow 能在 Node 里跑。

**音源**

- **GeneralUser GS**、**FluidR3 GM**，以及曲笛／北箫／口弦三个 **CC0** 中国民乐采样——CC0 意味着作者放弃了全部权利，但仍值得写一句谢谢。

**参考过的项目**

- **[zeroa234/dsh-midi-studio](https://github.com/zeroa234/dsh-midi-studio)**（**BSD-3-Clause**）— 早期设计阶段参考过它的工具划分与交付流程，详见 `THIRD_PARTY_NOTICES.md` 第三节。

每个组件的版本、许可证全文与合规说明，都在 **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)** 里；许可证正文在 `licenses/` 目录。

> 我们采用 **GPL-3.0-or-later**，取依赖链中要求最高的协议。LGPL 的 Verovio、FluidSynth、lamejs 均以独立模块方式调用、未修改源码，符合其再链接要求。Bravura 字体（SIL OFL-1.1）的保留字体名条款也已在声明中标注。

## 许可证

**GPL-3.0-or-later**——取依赖链中要求最高的协议，以满足所有上游依赖。完整声明见 `THIRD_PARTY_NOTICES.md`，许可证全文见 `LICENSE`。
