/*
 * Copyright (c) 2026, zeroa234
 * Derived from dsh-midi-studio (https://github.com/zeroa234/dsh-midi-studio)
 * under the BSD-3-Clause license. Modifications Copyright (c) 2026.
 * See THIRD_PARTY_NOTICES.md for the full license notice and disclaimer.
 */
/**
 * FluidSynth WASM（js-synthesizer 2.4.6）无头渲染：MIDI → 立体声样本。
 * PoC 已验证：与原生 fluidsynth 波形相关性 0.85+（同引擎），渲染速度 100+ 倍实时
 * （3.8s 曲目约 33ms 渲染，引擎初始化后）。
 * 合成器实例进程内复用（音色库只加载一次），每轮渲染前 midiSystemReset 清状态。
 */
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import { parseSmf, songDurationSec } from './smf.js';
import { audioStats, trimSilence } from './wav.js';
const require = createRequire(import.meta.url);
const JSSynth = require('js-synthesizer');
const libfluidsynth = require('js-synthesizer/libfluidsynth');
export const SAMPLE_RATE = 44100;
const CHUNK = 4096;
let synth = null;
let sfontId = null;
let loadedSoundfontPath = null;
/** 渲染互斥链：单例合成器不支持并发，并发调用排队串行执行 */
let renderQueue = Promise.resolve();
async function ensureSynth() {
    if (synth)
        return synth;
    JSSynth.Synthesizer.initializeWithFluidSynthModule(libfluidsynth);
    await JSSynth.waitForReady();
    // 静音 libfluidsynth 的引擎日志（如 fluid_stat stub 报错、无效采样 loop 警告等噪音），
    // 保留 Panic 级。真实失败仍会以异常/结果统计（peak≈0）形式暴露，不依赖引擎日志。
    try {
        if (typeof JSSynth.disableLogging === 'function') {
            JSSynth.disableLogging(JSSynth.LogLevel?.Error ?? 1);
        }
    }
    catch { /* 忽略 */ }
    synth = new JSSynth.Synthesizer();
    synth.init(SAMPLE_RATE, { initialGain: 0.5 });
    return synth;
}
function toArrayBuffer(buf) {
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}
export async function renderMidi(opts) {
    // 排队串行：避免并发的 render 调用互相踩单例合成器状态
    const run = renderQueue.then(() => doRender(opts));
    renderQueue = run.catch(() => { });
    return run;
}
async function doRender(opts) {
    const s = await ensureSynth();
    const gain = opts.gain ?? 0.5;
    s.setGain(gain);
    // 音色库切换时才重新加载
    if (loadedSoundfontPath !== opts.soundfontPath) {
        if (sfontId !== null) {
            try {
                s.unloadSFont(sfontId);
            }
            catch { /* 忽略 */ }
            sfontId = null;
        }
        const sfBuf = fs.readFileSync(opts.soundfontPath);
        sfontId = await s.loadSFont(toArrayBuffer(sfBuf));
        loadedSoundfontPath = opts.soundfontPath;
    }
    // 清上一轮渲染的残留状态（GM reset）
    s.midiSystemReset();
    const midBuf = fs.readFileSync(opts.midiPath);
    await s.addSMFDataToPlayer(toArrayBuffer(midBuf));
    await s.playPlayer();
    const t0 = Date.now();
    // 渲染护栏：最大输出音频时长（2h），防止异常 MIDI 让循环永不退出
    const MAX_AUDIO_SEC = 2 * 60 * 60;
    const maxFrames = MAX_AUDIO_SEC * SAMPLE_RATE;
    // 预估总帧数（歌曲时长 + 混响尾音），预分配避免逐块累积；偏差由倍增扩容兜底
    let estFrames = 0;
    try {
        const song = parseSmf(midBuf);
        const durSec = songDurationSec(song);
        estFrames = Math.min(maxFrames, Math.ceil((durSec + (opts.tailSeconds ?? 2.5)) * SAMPLE_RATE));
    }
    catch { /* 解析失败就按最大时长预分配 */
        estFrames = maxFrames;
    }
    let L = new Float32Array(Math.max(CHUNK, estFrames));
    let R = new Float32Array(Math.max(CHUNK, estFrames));
    let written = 0;
    const push = (lb, rb) => {
        if (written + CHUNK > L.length) {
            const newLen = Math.min(maxFrames, Math.max(L.length * 2, written + CHUNK));
            const nL = new Float32Array(newLen);
            nL.set(L.subarray(0, written));
            L = nL;
            const nR = new Float32Array(newLen);
            nR.set(R.subarray(0, written));
            R = nR;
        }
        if (written >= maxFrames)
            return;
        const n = Math.min(CHUNK, maxFrames - written);
        L.set(lb.subarray(0, n), written);
        R.set(rb.subarray(0, n), written);
        written += n;
    };
    const bufs = [new Float32Array(CHUNK), new Float32Array(CHUNK)];
    try {
        while ((s.isPlayerPlaying() || s.isPlaying()) && written < maxFrames) {
            s.render(bufs);
            push(bufs[0], bufs[1]);
        }
        await s.waitForPlayerStopped();
        const tailChunks = Math.ceil(((opts.tailSeconds ?? 2.5) * SAMPLE_RATE) / CHUNK);
        for (let i = 0; i < tailChunks && written < maxFrames; i++) {
            s.render(bufs);
            push(bufs[0], bufs[1]);
        }
    }
    finally {
        // 无论成功/异常都释放 player，避免残留状态污染下一次复用的合成器
        try {
            s.stopPlayer();
        }
        catch { /* 忽略 */ }
        try {
            s.closePlayer();
        }
        catch { /* 忽略 */ }
    }
    const renderMs = Date.now() - t0;
    L = L.subarray(0, written);
    R = R.subarray(0, written);
    let samples = [L, R];
    let trimmedFrames = written;
    if (opts.trim !== false) {
        samples = trimSilence(samples, SAMPLE_RATE, opts.trimThreshold ?? 0.001, 0.3);
        trimmedFrames = samples[0].length;
    }
    const stats = audioStats(samples);
    return {
        samples,
        sampleRate: SAMPLE_RATE,
        durationSec: samples[0].length / SAMPLE_RATE,
        renderMs,
        peak: stats.peak,
        rms: stats.rms,
        trimmedFrames,
    };
}
/** 释放合成器（插件卸载时调用） */
export function disposeSynth() {
    if (synth) {
        try {
            synth.close();
        }
        catch { /* 忽略 */ }
        synth = null;
        sfontId = null;
        loadedSoundfontPath = null;
    }
}
/** 供 info 工具显示：当前引擎状态 */
export function synthStatus() {
    return { ready: synth !== null, soundfont: loadedSoundfontPath };
}