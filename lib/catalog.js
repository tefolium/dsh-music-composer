/**
 * 可选音源目录。默认 GeneralUser GS（SF3，8.4MB，加载快、占地小）。
 * 所有音源都按需下载到缓存目录，不随插件预埋。
 * 用户也可把自己的 .sf2/.sf3 放进缓存目录，或直接给绝对路径。
 */
export const SOUND_FONTS = [
  {
    id: 'generaluser-gs',
    name: 'GeneralUser GS',
    file: 'GeneralUserGS.sf3',
    gm: true,  // 多音色 GM 音源：auto 选源时优先，可当主音源
    size: '约 8.4 MB',
    desc: '默认音源。261 个音色 + 13 套鼓，体积小、加载快，GM/GS 兼容。综合最均衡。',
    urls: [
      'https://cdn.jsdelivr.net/gh/spessasus/SpessaSynth@master/soundfonts/GeneralUserGS.sf3',
      'https://raw.githubusercontent.com/spessasus/SpessaSynth/master/soundfonts/GeneralUserGS.sf3',
    ],
  },
  {
    id: 'fluid-r3',
    name: 'FluidR3 GM',
    file: 'FluidR3_GM.sf3',
    gm: true,  // 多音色 GM 音源
    size: '约 36 MB（SF3 压缩版）',
    desc: '开源社区传奇，GM 128 音色齐全，钢琴暖、弦乐厚，混音一致。古典与一般编曲首选。',
    urls: [
      'https://cdn.jsdelivr.net/gh/spessasus/SpessaSynth@master/soundfonts/FluidR3_GM.sf3',
      'https://raw.githubusercontent.com/spessasus/SpessaSynth/master/soundfonts/FluidR3_GM.sf3',
    ],
  },
  // ── 中国民乐补充音源（CC0，单音色，配合 multitrack 分轨渲染使用）──
  // 注意：这些是「单音色 SF2」——整个库只有一件乐器，加载后所有音符都是它。
  // 不能当通用主音源，须用 multitrack 工具按通道分组、各组指定自己的音源渲染后混音。
  {
    id: 'cn-qudi',
    name: '中国笛 · 曲笛（CC0）',
    file: 'Qudi_Raw.sf2',
    size: '约 5.4 MB',
    desc: '中国竹笛（曲笛）真实采样，NeoSoundFonts 录制，CC0。吹管类单音色，需配合 multitrack 使用。',
    urls: [
      'https://cdn.jsdelivr.net/gh/NeoSoundFonts/pattingthestar-instruments@main/Qudi%20(Raw).sf2',
      'https://raw.githubusercontent.com/NeoSoundFonts/pattingthestar-instruments/main/Qudi%20(Raw).sf2',
    ],
  },
  {
    id: 'cn-beixiao',
    name: '中国箫 · 北箫（CC0）',
    file: 'Beixiao_Looped.sf2',
    size: '约 5.5 MB',
    desc: '北箫真实采样（交叉淡入循环，适合长音），CC0。吹管类单音色，需配合 multitrack 使用。',
    urls: [
      'https://cdn.jsdelivr.net/gh/NeoSoundFonts/pattingthestar-instruments@main/Beixiao%20Looped.sf2',
      'https://raw.githubusercontent.com/NeoSoundFonts/pattingthestar-instruments/main/Beixiao%20Looped.sf2',
    ],
  },
  {
    id: 'cn-kouxian',
    name: '口弦（CC0）',
    file: 'Kouxian_Raw.sf2',
    size: '约 2.2 MB',
    desc: '中国少数民族口弦（簧片乐器）真实采样，CC0。体积最小的中国民乐补充音源，需配合 multitrack 使用。',
    urls: [
      'https://cdn.jsdelivr.net/gh/NeoSoundFonts/pattingthestar-instruments@main/Kouxian%20Raw.sf2',
      'https://raw.githubusercontent.com/NeoSoundFonts/pattingthestar-instruments/main/Kouxian%20Raw.sf2',
    ],
  },
  // 注：Arachno SoundFont 为作者提供的非商业 freeware（部分采样授权不明），
  // 不是可自由再分发的自由许可证，故本项目不提供其下载链接。用户可自备放入缓存目录。
];

export function findFont(id) {
  return SOUND_FONTS.find((f) => f.id === id);
}
