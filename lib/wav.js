/*
 * Copyright (c) 2026, zeroa234
 * Derived from dsh-midi-studio (https://github.com/zeroa234/dsh-midi-studio)
 * under the BSD-3-Clause license. Modifications Copyright (c) 2026.
 * See THIRD_PARTY_NOTICES.md for the full license notice and disclaimer.
 */
/**
 * WAV 读写 / 静音裁剪 / 混音 / 峰值归一 / MP3 编码（lamejs，纯 JS，免 ffmpeg）。
 */
import * as fs from 'node:fs';
// @breezystack/lamejs：修复了原版 lamejs 在 Node 下的 MPEGMode 全局变量 bug；
// ESM 优先包，用动态 import 加载
let lamejsPromise = null;
function getLamejs() {
    lamejsPromise ??= import('@breezystack/lamejs').then((m) => m.default ?? m);
    return lamejsPromise;
}
const clampF = (v) => Math.min(1, Math.max(-1, v));
export function readWav(path) {
    const buf = fs.readFileSync(path);
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF')
        throw new Error(`${path} 不是有效 WAV`);
    let channels = 2;
    let sampleRate = 44100;
    let bits = 16;
    let floatFmt = false;
    let dataOffset = -1;
    let dataSize = 0;
    let off = 12;
    while (off + 8 <= buf.length) {
        const id = buf.toString('ascii', off, off + 4);
        const size = buf.readUInt32LE(off + 4);
        if (id === 'fmt ') {
            // fmt 块至少 16 字节，且不得越界
            if (off + 8 + Math.min(size, 16) > buf.length)
                throw new Error(`${path} fmt 块越界`);
            const fmt = buf.readUInt16LE(off + 8);
            channels = buf.readUInt16LE(off + 10);
            sampleRate = buf.readUInt32LE(off + 12);
            bits = buf.readUInt16LE(off + 22);
            floatFmt = fmt === 3;
        }
        else if (id === 'data') {
            dataOffset = off + 8;
            dataSize = size;
            // data 块不得越界（畸形文件直接报错，避免读到缓冲区外抛 RangeError）
            if (dataOffset + dataSize > buf.length)
                throw new Error(`${path} data 块越界（声明 ${dataSize} 字节，文件仅 ${buf.length - dataOffset} 字节）`);
            break;
        }
        off += 8 + size + (size & 1);
    }
    if (dataOffset < 0)
        throw new Error(`${path} 缺少 data 块`);
    const frames = Math.floor(dataSize / (channels * (bits / 8)));
    const samples = [];
    const bytes = bits / 8;
    for (let c = 0; c < channels; c++) {
        const arr = new Float32Array(frames);
        for (let i = 0; i < frames; i++) {
            const p = dataOffset + (i * channels + c) * bytes;
            let v = 0;
            if (floatFmt && bits === 32) {
                v = buf.readFloatLE(p);
            }
            else if (bits === 16) {
                v = buf.readInt16LE(p) / 32768;
            }
            else if (bits === 24) {
                const s = (buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16)) << 8;
                v = s / 2147483648;
            }
            else if (bits === 8) {
                v = (buf[p] - 128) / 128;
            }
            else if (bits === 32) {
                v = buf.readInt32LE(p) / 2147483648;
            }
            arr[i] = v;
        }
        samples.push(arr);
    }
    return { sampleRate, channels, samples };
}
export function wavToBuffer(samples, sampleRate) {
    const frames = samples[0].length;
    const channels = samples.length;
    const dataSize = frames * channels * 2;
    const buf = Buffer.alloc(44 + dataSize);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + dataSize, 4);
    buf.write('WAVE', 8);
    buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(channels, 22);
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate * channels * 2, 28);
    buf.writeUInt16LE(channels * 2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(dataSize, 40);
    let off = 44;
    for (let i = 0; i < frames; i++) {
        for (let c = 0; c < channels; c++) {
            buf.writeInt16LE((clampF(samples[c][i]) * 32767) | 0, off);
            off += 2;
        }
    }
    return buf;
}
export function writeWavFile(path, samples, sampleRate) {
    const buf = wavToBuffer(samples, sampleRate);
    fs.writeFileSync(path, buf);
    return buf.length;
}
/** 裁掉尾部静音（默认 -60dB 阈值），保留 keepSec 余量；全静音输入直接剪空 */
export function trimSilence(samples, sampleRate, threshold = 0.001, keepSec = 0.3) {
    const frames = samples[0].length;
    let last = -1;
    for (let i = frames - 1; i >= 0; i--) {
        let peak = 0;
        for (const ch of samples)
            peak = Math.max(peak, Math.abs(ch[i]));
        if (peak > threshold) {
            last = i;
            break;
        }
    }
    if (last < 0)
        return samples.map(() => new Float32Array(0));
    // last + 1：包含最后一个非静音样本；再加 keepSec 余量
    const keep = Math.min(frames, last + 1 + Math.floor(keepSec * sampleRate));
    return samples.map((ch) => ch.subarray(0, keep).slice());
}
/**
 * 线性重采样（用于混音时统一采样率）。
 * 注意：线性插值无抗混叠低通，高频内容重采样时可能产生镜像混叠——
 * 对音乐混音场景（源与目标采样率通常一致或接近）足够；如需严格质量，
 * 应在重采样前加低通滤波。
 */
function resample(src, fromRate, toRate) {
    if (fromRate === toRate)
        return src.slice();
    const ratio = fromRate / toRate;
    const outLen = Math.floor(src.length / ratio);
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
        const pos = i * ratio;
        const i0 = Math.floor(pos);
        const frac = pos - i0;
        const a = src[i0] ?? 0;
        const b = src[i0 + 1] ?? a;
        out[i] = a + (b - a) * frac;
    }
    return out;
}
/** 多轨 WAV 混音（输出立体声）。noClamp=true 时不在整数域截平，交给后续 peakNormalize。 */
export function mixTracks(inputs, outRate = 44100, noClamp = false) {
    const loaded = [];
    let maxFrames = 0;
    const meta = [];
    for (const inp of inputs) {
        const data = readWav(inp.path);
        const rate = outRate || data.sampleRate;
        const resampled = data.samples.map((ch) => resample(ch, data.sampleRate, rate));
        maxFrames = Math.max(maxFrames, resampled[0].length);
        let peak = 0;
        let sumSq = 0;
        for (const ch of resampled) {
            for (let i = 0; i < ch.length; i++) {
                peak = Math.max(peak, Math.abs(ch[i]));
                sumSq += ch[i] * ch[i];
            }
        }
        meta.push({ path: inp.path, frames: resampled[0].length, peak, rms: Math.sqrt(sumSq / Math.max(1, resampled[0].length * resampled.length)) });
        loaded.push({ path: inp.path, data: { sampleRate: rate, channels: resampled.length, samples: resampled } });
    }
    const L = new Float32Array(maxFrames);
    const R = new Float32Array(maxFrames);
    let clipCount = 0;
    for (let i = 0; i < loaded.length; i++) {
        const { data } = loaded[i];
        const cfg = inputs[i];
        const gain = cfg.gain ?? 1;
        const pan = cfg.pan ?? 0;
        const panL = Math.cos(((pan + 1) * Math.PI) / 4);
        const panR = Math.sin(((pan + 1) * Math.PI) / 4);
        const mono = data.samples.length === 1 ? data.samples[0] : null;
        for (let f = 0; f < maxFrames; f++) {
            const inL = mono ? mono[f] ?? 0 : data.samples[0][f] ?? 0;
            const inR = mono ? mono[f] ?? 0 : (data.samples[1] ?? data.samples[0])[f] ?? 0;
            L[f] += inL * gain * panL;
            R[f] += inR * gain * panR;
        }
    }
    if (!noClamp) {
        for (let f = 0; f < maxFrames; f++) {
            if (Math.abs(L[f]) > 1 || Math.abs(R[f]) > 1)
                clipCount++;
            L[f] = clampF(L[f]);
            R[f] = clampF(R[f]);
        }
    } else {
        for (let f = 0; f < maxFrames; f++) {
            if (Math.abs(L[f]) > 1 || Math.abs(R[f]) > 1) clipCount++; // 仅统计，不截平
        }
    }
    return { samples: [L, R], sampleRate: outRate, inputs: meta, clipCount };
}
/** 峰值归一化到 target（0-1）。峰值超过 target 时同样衰减（避免限幅残留） */
export function peakNormalize(samples, target = 0.89) {
    let peak = 0;
    for (const ch of samples)
        for (let i = 0; i < ch.length; i++)
            peak = Math.max(peak, Math.abs(ch[i]));
    if (peak <= 0 || peak === target)
        return peak;
    const scale = target / peak;
    for (const ch of samples)
        for (let i = 0; i < ch.length; i++)
            ch[i] *= scale;
    return target;
}
/** 峰值 / RMS 统计 */
export function audioStats(samples) {
    let peak = 0;
    let sumSq = 0;
    let n = 0;
    for (const ch of samples) {
        for (let i = 0; i < ch.length; i++) {
            peak = Math.max(peak, Math.abs(ch[i]));
            sumSq += ch[i] * ch[i];
            n++;
        }
    }
    return { peak, rms: Math.sqrt(sumSq / Math.max(1, n)), frames: samples[0]?.length ?? 0 };
}
/** 立体声 Float32 → MP3（@breezystack/lamejs，纯 JS LAME 移植） */
export async function encodeMp3(samples, sampleRate, kbps = 192) {
    const lamejs = await getLamejs();
    const enc = new lamejs.Mp3Encoder(2, sampleRate, kbps);
    const frames = samples[0].length;
    const chunk = 1152 * 4;
    const out = [];
    const to16 = (ch) => {
        const arr = new Int16Array(ch.length);
        for (let i = 0; i < ch.length; i++)
            arr[i] = (clampF(ch[i]) * 32767) | 0;
        return arr;
    };
    const L = to16(samples[0]);
    const R = to16(samples.length > 1 ? samples[1] : samples[0]);
    for (let off = 0; off < frames; off += chunk) {
        const end = Math.min(frames, off + chunk);
        const encData = enc.encodeBuffer(L.subarray(off, end), R.subarray(off, end));
        if (encData.length)
            out.push(Buffer.from(encData));
    }
    const tail = enc.flush();
    if (tail.length)
        out.push(Buffer.from(tail));
    return Buffer.concat(out);
}