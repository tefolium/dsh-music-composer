/*
 * Copyright (c) 2026, zeroa234
 * Derived from dsh-midi-studio (https://github.com/zeroa234/dsh-midi-studio)
 * under the BSD-3-Clause license. Modifications Copyright (c) 2026.
 * See THIRD_PARTY_NOTICES.md for the full license notice and disclaimer.
 */
/**
 * 作曲：把结构化乐谱 spec 生成 MIDI（.mid）。
 * spec 全部用「拍」（四分音符）为单位，内部换算 tick，缓冲排序后写出。
 */
import { writeSmf } from './smf.js';
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export function composeSong(spec) {
    const tpq = spec.tpq ?? 480;
    const bpm = spec.bpm ?? 100;
    const tracks = [];
    // 多段 tempo：校验并排序
    const tempos = [];
    if (spec.tempos?.length) {
        for (const t of spec.tempos) {
            if (!Number.isFinite(t.beat) || t.beat < 0)
                throw new Error(`无效 tempo beat ${t.beat}`);
            if (!Number.isFinite(t.bpm) || t.bpm <= 0 || t.bpm > 400)
                throw new Error(`无效 tempo BPM ${t.bpm}（范围 1-400）`);
            tempos.push({ beat: t.beat, bpm: t.bpm });
        }
        tempos.sort((a, b) => a.beat - b.beat);
    }
    // 指挥轨：标题 + 速度 + 拍号（缺省 true，保持向后兼容）
    if (spec.conductor !== false) {
        const conductorEvents = [];
        if (spec.title)
            conductorEvents.push({ tick: 0, type: 'text', text: spec.title });
        // 拍号必须写进 MIDI（FF 58），否则 compose → score(midi_path) 往返永远按 4/4 排版。
        // 缺省 4/4；非法值直接报错，不静默回落（静默回落正是 D2 那个「不报错就走错」的洞）。
        const ts = spec.timeSignature ?? { numerator: 4, denominator: 4 };
        if (!Number.isInteger(ts.numerator) || ts.numerator < 1 || ts.numerator > 255)
            throw new Error(`无效拍号分子 ${ts.numerator}（1-255 的整数）`);
        if (![1, 2, 4, 8, 16, 32].includes(ts.denominator))
            throw new Error(`无效拍号分母 ${ts.denominator}（1/2/4/8/16/32）`);
        conductorEvents.push({ tick: 0, type: 'timeSignature', numerator: ts.numerator, denominator: ts.denominator });
        if (tempos.length) {
            for (const t of tempos) {
                conductorEvents.push({ tick: Math.round(t.beat * tpq), type: 'tempo', tempoUs: Math.round(60_000_000 / t.bpm) });
            }
        }
        else {
            conductorEvents.push({ tick: 0, type: 'tempo', tempoUs: Math.round(60_000_000 / bpm) });
        }
        conductorEvents.push({ tick: 0, type: 'trackName', text: spec.title ?? 'Conductor' });
        tracks.push({ events: conductorEvents });
    }
    // 通道自动分配：鼓轨固定 9，其余按序 0-8、10-15（最多 15 条旋律轨）
    const MELODIC_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
    let nextMelodic = 0;
    const used = new Set();
    const allocChannel = (t) => {
        if (t.channel !== undefined) {
            if (!Number.isInteger(t.channel) || t.channel < 0 || t.channel > 15) {
                throw new Error(`无效通道 ${t.channel}：MIDI 通道范围 0-15`);
            }
            used.add(t.channel);
            return t.channel;
        }
        if (t.is_drum) {
            used.add(9);
            return 9;
        }
        while (nextMelodic < MELODIC_CHANNELS.length && used.has(MELODIC_CHANNELS[nextMelodic]))
            nextMelodic++;
        if (nextMelodic >= MELODIC_CHANNELS.length) {
            throw new Error('通道不足：最多 15 条旋律轨（通道 0-8、10-15，9 为鼓轨），或显式指定 channel 复用通道');
        }
        const ch = MELODIC_CHANNELS[nextMelodic];
        used.add(ch);
        return ch;
    };
    for (const ts of spec.tracks) {
        const channel = allocChannel(ts);
        const events = [];
        events.push({ tick: 0, type: 'trackName', text: ts.name ?? `Track ${channel}` });
        if (ts.program !== undefined)
            events.push({ tick: 0, type: 'program', channel, program: clamp(ts.program, 0, 127) });
        for (const n of ts.notes ?? []) {
            const onTick = Math.max(0, Math.round(n.beat * tpq));
            const offTick = Math.max(onTick + 1, Math.round((n.beat + Math.max(0.01, n.dur)) * tpq));
            events.push({ tick: onTick, type: 'noteOn', channel, note: clamp(Math.round(n.pitch), 0, 127), velocity: clamp(n.velocity ?? 96, 1, 127) });
            events.push({ tick: offTick, type: 'noteOff', channel, note: clamp(Math.round(n.pitch), 0, 127), velocity: 64 });
        }
        tracks.push({ events });
    }
    return { format: 1, tpq, tracks };
}
export function composeMidiBuffer(spec) {
    return writeSmf(composeSong(spec));
}
/** 估算 spec 的时长（拍） */
export function specLengthBeats(spec) {
    let max = 0;
    for (const t of spec.tracks) {
        for (const n of t.notes ?? [])
            max = Math.max(max, n.beat + n.dur);
    }
    return max;
}