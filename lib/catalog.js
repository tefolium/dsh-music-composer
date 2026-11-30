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
    size: '约 36 MB（SF3 压缩版）',
    desc: '开源社区传奇，GM 128 音色齐全，钢琴暖、弦乐厚，混音一致。古典与一般编曲首选。',
    urls: [
      'https://cdn.jsdelivr.net/gh/spessasus/SpessaSynth@master/soundfonts/FluidR3_GM.sf3',
      'https://raw.githubusercontent.com/spessasus/SpessaSynth/master/soundfonts/FluidR3_GM.sf3',
    ],
  },
  // 注：Arachno SoundFont 为作者提供的非商业 freeware（部分采样授权不明），
  // 不是可自由再分发的自由许可证，故本项目不提供其下载链接。用户可自备放入缓存目录。
];

export function findFont(id) {
  return SOUND_FONTS.find((f) => f.id === id);
}
