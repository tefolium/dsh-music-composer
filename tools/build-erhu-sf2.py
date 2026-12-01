#!/usr/bin/env python3
"""
从 CC0 二胡采样（.wav）构建 SF2（SoundFont 2）音源。

为什么有这个脚本：仓库不随包分发二胡音源（采样体积大且版权归属独立），
但用户应当能从公开 CC0 采样自行复现出同样的 erhu.sf2。这就是复现步骤。

用法:
    python tools/build-erhu-sf2.py --src <采样目录> --out erhu.sf2 [--pitch-offset -12]

采样命名约定（本脚本据此推断音高）:
    erhu_<音名><八度>_sus_rr<循环号>.wav
    例如 erhu_a4_sus_rr1.wav / erhu_c#3_sus_rr2.wav

--pitch-offset:
    某些采样包的实际音高比文件名标注低八度；此时传 -12 修正 shdr.origPitch。
    默认 0（按文件名原样）。

版权:
    本脚本为 dsh-music-composer 自写代码（GPL-3.0-or-later）。
    SF2 格式规范由 Creative Technology / E-mu Systems 公开，本脚本仅按结构写出原始字节。
"""
import argparse
import glob
import os
import re
import struct
import sys
import wave

NOTE = {
    'c': 0, 'c#': 1, 'db': 1, 'd': 2, 'd#': 3, 'eb': 3, 'e': 4, 'f': 5,
    'f#': 6, 'gb': 6, 'g': 7, 'g#': 8, 'ab': 8, 'a': 9, 'a#': 10, 'bb': 10, 'b': 11,
}
NAME_RE = re.compile(r'erhu_([a-g]#?|db|eb|gb|ab|bb)(\d)_sus_rr\d+\.wav$', re.I)


def key_of(filename):
    """文件名 → MIDI 音高（C4 = 60）。"""
    m = NAME_RE.match(os.path.basename(filename))
    if not m:
        return None
    return 12 * (int(m.group(2)) + 1) + NOTE[m.group(1).lower()]


def read_mono16(path):
    """读 wav → 单声道 16-bit PCM（支持 8/16/24/32-bit 与多声道）。"""
    with wave.open(path, 'rb') as w:
        ch, sw, sr, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
        raw = w.readframes(n)
    if sw == 2:
        if ch == 1:
            return raw, sr
        # 多声道：取第一声道
        out = bytearray()
        for i in range(n):
            p = i * ch * 2
            out += raw[p:p + 2]
        return bytes(out), sr
    if sw in (3, 4):
        b = memoryview(raw).cast('B')
        out = bytearray(n * 2)
        for i in range(n):
            p = i * ch * sw
            if sw == 3:
                v = b[p] | (b[p + 1] << 8) | (b[p + 2] << 16)
                if v & 0x800000:
                    v -= 0x1000000
                v >>= 8
            else:
                v = b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)
                if v & 0x80000000:
                    v -= 0x100000000
                v >>= 16
            struct.pack_into('<h', out, i * 2, max(-32768, min(32767, v)))
        return bytes(out), sr
    raise SystemExit(f'不支持的位深 {sw * 8} bit: {path}')


def chunk(cid, data):
    """SF2 RIFF chunk（奇数长度补一个填充字节）。"""
    return cid + struct.pack('<I', len(data)) + data + (b'\0' if len(data) % 2 else b'')


def phdr(name, preset, bank, bag_index):
    e = bytearray(38)
    e[0:20] = name.encode('ascii')[:19].ljust(20, b'\0')
    struct.pack_into('<HHH', e, 20, preset, bank, bag_index)
    return bytes(e)


def ihdr(name, bag_index):
    e = bytearray(22)
    e[0:20] = name.encode('ascii')[:19].ljust(20, b'\0')
    struct.pack_into('<H', e, 20, bag_index)
    return bytes(e)


def build(src_dir, out_path, pitch_offset=0, preset_name='Erhu Sus', instrument_name='Erhu'):
    files = sorted(glob.glob(os.path.join(src_dir, '*.wav')))
    samples = []
    for p in files:
        k = key_of(p)
        if k is None:
            continue
        data, sr = read_mono16(p)
        samples.append({'key': k, 'name': os.path.basename(p), 'data': data, 'rate': sr})
    samples.sort(key=lambda s: s['key'])
    if not samples:
        raise SystemExit(f'{src_dir} 里没有符合 erhu_<音名><八度>_sus_rrN.wav 的采样')

    # 采样数据区
    smpl = bytearray()
    offsets = []
    for s in samples:
        offsets.append(len(smpl) // 2)
        smpl += s['data'] + b'\0\0'
    smpl = bytes(smpl)

    n = len(samples)
    phdr_b = phdr(preset_name, 0, 0, 0) + phdr('EOS', 0, 0, n)
    pbag = b''.join(struct.pack('<HH', i, 0) for i in range(n)) + struct.pack('<HH', n, 0)
    pgen = b''.join(struct.pack('<HH', 41, i) for i in range(n)) + struct.pack('<HH', 41, n - 1)
    inst = b''.join(ihdr(f'{instrument_name} {s["key"]}', i) for i, s in enumerate(samples)) + ihdr('EOS', n)
    ibag = b''.join(struct.pack('<HH', i, 0) for i in range(n)) + struct.pack('<HH', n, 0)
    igen = b''.join(struct.pack('<HH', 53, i) for i in range(n)) + struct.pack('<HH', 53, n - 1)

    shdr = bytearray()
    for i, s in enumerate(samples):
        e = bytearray(46)
        e[0:20] = s['name'].encode('ascii')[:19].ljust(20, b'\0')
        st, en = offsets[i], offsets[i] + len(s['data']) // 2 - 1
        struct.pack_into('<IIIII', e, 20, st, en, st, en, s['rate'])
        orig = max(0, min(127, s['key'] + pitch_offset))
        struct.pack_into('<BBHH', e, 40, orig, 0, 0, 1)
        shdr += e
    shdr += bytes(46)  # EOS 记录

    mod = struct.pack('<HHHHH', 0, 0, 0, 0, 0)
    pdta = b''.join([
        chunk(b'phdr', phdr_b), chunk(b'pbag', pbag), chunk(b'pmod', mod), chunk(b'pgen', pgen),
        chunk(b'inst', inst), chunk(b'ibag', ibag), chunk(b'imod', mod), chunk(b'igen', igen),
        chunk(b'shdr', shdr),
    ])
    sdta = chunk(b'smpl', smpl)
    info = b''.join([
        chunk(b'ifil', struct.pack('<HH', 2, 1)),
        chunk(b'isng', b'FluidSynth'),
        chunk(b'INAM', preset_name.encode('ascii')),
    ])
    riff = chunk(b'LIST', b'INFO' + info) + chunk(b'LIST', b'sdta' + sdta) + chunk(b'LIST', b'pdta' + pdta)
    data = b'RIFF' + struct.pack('<I', len(riff) + 4) + b'sfbk' + riff

    with open(out_path, 'wb') as f:
        f.write(data)
    return len(samples), len(data)


def main():
    ap = argparse.ArgumentParser(description='从 CC0 二胡采样构建 SF2 音源')
    ap.add_argument('--src', required=True, help='采样目录（含 erhu_*_sus_rrN.wav）')
    ap.add_argument('--out', required=True, help='输出 .sf2 路径')
    ap.add_argument('--pitch-offset', type=int, default=0,
                    help='origPitch 偏移（采样实际音高偏低八度时传 -12），默认 0')
    ap.add_argument('--preset-name', default='Erhu Sus', help='预设名，默认 Erhu Sus')
    args = ap.parse_args()

    if not os.path.isdir(args.src):
        raise SystemExit(f'采样目录不存在: {args.src}')
    n, size = build(args.src, args.out, args.pitch_offset, args.preset_name)
    print(f'写出 {args.out}：{n} 个采样，{size} 字节，origPitch 偏移 {args.pitch_offset:+d}')


if __name__ == '__main__':
    main()
