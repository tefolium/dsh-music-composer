/*
 * Copyright (c) 2026, zeroa234
 * Derived from dsh-midi-studio (https://github.com/zeroa234/dsh-midi-studio)
 * under the BSD-3-Clause license. Modifications Copyright (c) 2026.
 * See THIRD_PARTY_NOTICES.md for the full license notice and disclaimer.
 */
/**
 * SMF (Standard MIDI File) parser & writer.
 * 铁律：所有事件用绝对 tick，写出时统一排序再转 delta——绝不按调用顺序直接写。
 * （Python 版 midi_template.py 的血泪教训移植）
 */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export function readVarint(data, off) {
    let value = 0;
    let bytes = 0;
    for (;;) {
        if (off >= data.length)
            throw new Error('MIDI varint out of range');
        const b = data[off++];
        // 用乘法而非 <<7：避免 32 位溢出把大值变成负数
        value = value * 128 + (b & 0x7f);
        if (++bytes > 6)
            throw new Error('MIDI varint 过长（超过 6 字节）');
        if ((b & 0x80) === 0)
            return { value, next: off };
    }
}
export function encodeVarint(v) {
    const parts = [v % 128];
    v = Math.floor(v / 128);
    while (v > 0) {
        parts.unshift((v % 128) | 0x80);
        v = Math.floor(v / 128);
    }
    return Buffer.from(parts);
}
export function parseSmf(buf) {
    if (buf.length < 14 || buf.toString('ascii', 0, 4) !== 'MThd') {
        throw new Error('不是有效的 MIDI 文件（缺 MThd 头）');
    }
    const headerLen = buf.readUInt32BE(4);
    const format = buf.readUInt16BE(8);
    const ntrks = buf.readUInt16BE(10);
    const tpq = buf.readUInt16BE(12);
    let off = 8 + headerLen;
    const tracks = [];
    for (let t = 0; t < ntrks; t++) {
        if (off + 8 > buf.length || buf.toString('ascii', off, off + 4) !== 'MTrk') {
            throw new Error(`轨道 ${t} 头损坏`);
        }
        const len = buf.readUInt32BE(off + 4);
        off += 8;
        tracks.push(parseTrack(buf.subarray(off, off + len)));
        off += len;
    }
    return { format, tpq, tracks };
}
function parseTrack(data) {
    const events = [];
    let i = 0;
    let tick = 0;
    let running = null;
    while (i < data.length) {
        const dt = readVarint(data, i);
        i = dt.next;
        tick += dt.value;
        let status = data[i];
        if (status === undefined)
            break;
        if (status < 0x80) {
            if (running === null)
                throw new Error('running status 缺少前置状态字节');
            status = running;
        }
        else {
            i++;
            running = status >= 0x80 && status < 0xf0 ? status : null;
        }
        if (status === 0xff) {
            const metaType = data[i++];
            const len = readVarint(data, i);
            i = len.next;
            const payload = data.subarray(i, i + len.value);
            i += len.value;
            switch (metaType) {
                case 0x03:
                    events.push({ tick, type: 'trackName', text: payload.toString('utf8') });
                    break;
                case 0x51:
                    events.push({
                        tick, type: 'tempo',
                        tempoUs: ((payload[0] ?? 0) << 16) | ((payload[1] ?? 0) << 8) | (payload[2] ?? 0),
                    });
                    break;
                case 0x58:
                    // FF 58 04 nn dd cc bb：nn 分子，dd 分母的 2 的幂（dd=3 → 8 分音符）
                    if (payload.length >= 2) {
                        events.push({
                            tick, type: 'timeSignature',
                            numerator: payload[0],
                            denominator: 1 << payload[1],
                        });
                    }
                    break;
                case 0x2f:
                    events.push({ tick, type: 'endOfTrack' });
                    break;
                case 0x01:
                    events.push({ tick, type: 'text', text: payload.toString('utf8') });
                    break;
                default:
                    events.push({ tick, type: 'unknownMeta', metaType, payload: Buffer.from(payload) });
            }
            continue;
        }
        if (status === 0xf0 || status === 0xf7) {
            const len = readVarint(data, i);
            const payload = data.subarray(len.next, len.next + len.value);
            i = len.next + len.value;
            events.push({ tick, type: 'sysex', payload: Buffer.concat([Buffer.from([status]), payload]) });
            continue;
        }
        // system common（带数据字节）：消耗后忽略，防止数据字节被当状态字节导致整轨错位
        if (status === 0xf1) {
            i += 1;
            continue;
        } // MTC quarter frame
        if (status === 0xf2) {
            i += 2;
            continue;
        } // song position pointer
        if (status === 0xf3) {
            i += 1;
            continue;
        } // song select
        if (status === 0xf6) {
            continue;
        } // tune request（无数据字节）
        const hi = status & 0xf0;
        const chan = status & 0x0f;
        if (hi === 0x90 || hi === 0x80) {
            const note = data[i++];
            const vel = data[i++];
            if (hi === 0x90 && vel === 0) {
                events.push({ tick, type: 'noteOff', channel: chan, note, velocity: 0 });
            }
            else {
                events.push({ tick, type: hi === 0x90 ? 'noteOn' : 'noteOff', channel: chan, note, velocity: vel });
            }
        }
        else if (hi === 0xb0) {
            events.push({ tick, type: 'control', channel: chan, control: data[i++], value: data[i++] });
        }
        else if (hi === 0xe0) {
            const lsb = data[i++];
            const msb = data[i++];
            events.push({ tick, type: 'pitchBend', channel: chan, bend: (((msb ?? 0) << 7) | (lsb ?? 0)) - 8192 });
        }
        else if (hi === 0xc0) {
            events.push({ tick, type: 'program', channel: chan, program: data[i++] });
        }
        else if (hi === 0xd0) {
            i++; // 通道触后，忽略
        }
        else if (hi === 0xa0) {
            i += 2; // 复音触后（polyphonic aftertouch），忽略
        }
    }
    return { events };
}
/**
 * 把 parseSmf 的结果转成 score/compose 用的 tracks 结构（按 MIDI 通道聚合）。
 * 用途：score 工具可直接吃 .mid 文件，不必让调用方把上千音符塞进参数。
 * @returns {Array<{name,program,is_drum,notes:[{beat,dur,pitch,velocity}]}>}
 */
export function smfToTracks(song) {
    const tpq = song.tpq || 480;
    const byChannel = new Map();
    for (const tr of song.tracks) {
        let trackName = null;
        for (const e of tr.events) {
            if (e.type === 'trackName') { trackName = e.text; break; }
        }
        for (const e of tr.events) {
            if (e.channel === undefined) continue;
            let g = byChannel.get(e.channel);
            if (g === undefined) {
                g = { name: trackName, program: undefined, isDrum: e.channel === 9, open: new Map(), notes: [] };
                byChannel.set(e.channel, g);
            }
            else if (g.name === null && trackName !== null) {
                g.name = trackName;
            }
            if (e.type === 'program') {
                g.program = e.program;
            }
            else if (e.type === 'noteOn' && e.velocity > 0) {
                const stack = g.open.get(e.note);
                if (stack === undefined) g.open.set(e.note, [{ tick: e.tick, vel: e.velocity }]);
                else stack.push({ tick: e.tick, vel: e.velocity });
            }
            else if (e.type === 'noteOff' || (e.type === 'noteOn' && e.velocity === 0)) {
                const stack = g.open.get(e.note);
                if (stack !== undefined && stack.length > 0) {
                    const on = stack.shift();
                    const durTicks = Math.max(1, e.tick - on.tick);
                    g.notes.push({
                        beat: on.tick / tpq,
                        dur: durTicks / tpq,
                        pitch: e.note,
                        velocity: on.vel,
                    });
                }
            }
        }
    }
    const out = [];
    for (const [channel, g] of [...byChannel.entries()].sort((a, b) => a[0] - b[0])) {
        if (g.notes.length === 0) continue;
        out.push({
            name: g.name !== null && g.name !== '' ? g.name : (g.isDrum ? 'Drums' : `Channel ${channel}`),
            program: g.program,
            is_drum: g.isDrum,
            notes: g.notes.sort((a, b) => a.beat - b.beat || a.pitch - b.pitch),
        });
    }
    return out;
}

/** 从 tempo 事件取 BPM（缺省 120），供谱面标注用。 */
export function smfTempoBpm(song) {
    for (const tr of song.tracks) {
        for (const e of tr.events) {
            if (e.type === 'tempo' && Number.isFinite(e.tempoUs) && e.tempoUs > 0) {
                return Math.round(60000000 / e.tempoUs);
            }
        }
    }
    return 120;
}

/**
 * 全曲所有 timeSignature 事件，按 tick 排序、同 tick 同拍号去重。
 * 返回 { list: [{tick, beat, numerator, denominator}], bad }：
 *  - list 只含合法事件（分子正整数、分母在 1/2/4/8/16/32 白名单内，与 MusicXML 的 beat-type 对齐）
 *  - bad 是非法事件数（numerator<=0、分母不在白名单、字段缺失）
 * 判「有没有多拍号」必须用 list.length，不能用 smfTimeSignatureCount——它把非法事件也算进去，
 * 会漏报单条非法，也会误报「有第一个合法拍号」（实际全曲没有合法拍号）。
 */
export function smfTimeSignatures(song) {
    const tpq = song.tpq || 480;
    const raw = [];
    let bad = 0;
    for (const tr of song.tracks) {
        for (const e of tr.events) {
            if (e.type !== 'timeSignature') continue;
            const num = e.numerator;
            const den = e.denominator;
            const okNum = Number.isInteger(num) && num > 0 && num <= 255;
            const okDen = [1, 2, 4, 8, 16, 32].includes(den);
            if (!okNum || !okDen) { bad++; continue; }
            raw.push({ tick: e.tick, beat: e.tick / tpq, numerator: num, denominator: den });
        }
    }
    raw.sort((a, b) => a.tick - b.tick);
    const list = [];
    // 去重两条规则：
    //  1) 同 tick 同拍号（多轨/指挥轨重复写）→ 折叠；
    //  2) 连续相同拍号（第三方 MIDI 常每小节重申一次）→ 折叠，只有**值变化**才算换拍号。
    //     否则「每小节重申 4/4」会被误报成「N 处拍号事件，中途换拍号暂不支持」。
    const seen = new Set();
    let lastTs = null;
    for (const e of raw) {
        const key = `${e.tick}|${e.numerator}/${e.denominator}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const tsKey = `${e.numerator}/${e.denominator}`;
        if (tsKey === lastTs) continue;
        lastTs = tsKey;
        list.push(e);
    }
    return { list, bad };
}

/**
 * 取第一个合法拍号（向后兼容；内部走 smfTimeSignatures，口径与 score 一致）。
 * 返回 { numerator, denominator } 或 null。
 */
export function smfTimeSignature(song) {
    const { list } = smfTimeSignatures(song);
    if (!list.length) return null;
    return { numerator: list[0].numerator, denominator: list[0].denominator };
}

/** 全曲 timeSignature 事件总数（含非法；判断多拍号请用 smfTimeSignatures().list.length）。 */
export function smfTimeSignatureCount(song) {
    let n = 0;
    for (const tr of song.tracks) {
        for (const e of tr.events) if (e.type === 'timeSignature') n++;
    }
    return n;
}

/**
 * 统计未配对的 noteOn / noteOff（按 channel+pitch 配对）。
 * 未配对的 noteOn 在 smfToTracks 里会被静默丢掉——不报错但少音，所以调用方要提示。
 */
export function smfUnpairedNotes(song) {
    const open = new Map();
    let unpairedOn = 0, unpairedOff = 0;
    const key = (e) => `${e.channel ?? 0}:${e.note}`;
    for (const tr of song.tracks) {
        for (const e of tr.events) {
            const isOn = e.type === 'noteOn' && (e.velocity ?? 0) > 0;
            const isOff = e.type === 'noteOff' || (e.type === 'noteOn' && (e.velocity ?? 0) === 0);
            if (isOn) {
                const k = key(e);
                const prev = open.get(k) || 0;
                if (prev > 0) unpairedOn++;   // 上一个同音还没关：多出来的 on
                open.set(k, prev + 1);
            } else if (isOff) {
                const k = key(e);
                const prev = open.get(k) || 0;
                if (prev > 0) {
                    if (prev === 1) open.delete(k); else open.set(k, prev - 1);
                } else {
                    unpairedOff++;
                }
            }
        }
    }
    let openLeft = 0;
    for (const v of open.values()) openLeft += v;
    return { unpairedOn, unpairedOff, openLeft };
}

export function writeSmf(song) {
    const chunks = [Buffer.from('MThd')];
    const header = Buffer.alloc(6);
    // 保留原始 format（0/1/2 round-trip）；format 0 若被拆成多轨则升级为 format 1 保证合法
    const fmt = song.format === 0 && song.tracks.length > 1 ? 1 : song.format;
    header.writeUInt16BE(fmt, 0);
    header.writeUInt16BE(song.tracks.length, 2);
    header.writeUInt16BE(song.tpq, 4);
    chunks.push(Buffer.from([0, 0, 0, 6]), header);
    for (const track of song.tracks) {
        chunks.push(Buffer.from('MTrk'));
        const body = encodeTrack(track.events);
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32BE(body.length, 0);
        chunks.push(lenBuf, body);
    }
    return Buffer.concat(chunks);
}
function encodeTrack(events) {
    // 过滤掉已有的 endOfTrack，末尾统一追加一个——避免 round-trip 出现重复 EOT
    const sorted = events
        .filter((e) => e.type !== 'endOfTrack')
        .map((e, i) => [e, i])
        .sort((a, b) => a[0].tick - b[0].tick || a[1] - b[1])
        .map((x) => x[0]);
    const parts = [];
    let last = 0;
    for (const ev of sorted) {
        parts.push(encodeVarint(Math.max(0, ev.tick - last)));
        last = ev.tick;
        const enc = encodeEvent(ev);
        if (enc.length)
            parts.push(enc);
    }
    parts.push(encodeVarint(0), Buffer.from([0xff, 0x2f, 0x00]));
    return Buffer.concat(parts);
}
function encodeEvent(ev) {
    switch (ev.type) {
        case 'noteOn':
            return Buffer.from([0x90 | (ev.channel ?? 0), clamp(ev.note ?? 0, 0, 127), clamp(ev.velocity ?? 100, 0, 127)]);
        case 'noteOff':
            return Buffer.from([0x80 | (ev.channel ?? 0), clamp(ev.note ?? 0, 0, 127), clamp(ev.velocity ?? 64, 0, 127)]);
        case 'control':
            return Buffer.from([0xb0 | (ev.channel ?? 0), clamp(ev.control ?? 0, 0, 127), clamp(ev.value ?? 0, 0, 127)]);
        case 'pitchBend': {
            const v = clamp((ev.bend ?? 0) + 8192, 0, 16383);
            return Buffer.from([0xe0 | (ev.channel ?? 0), v & 0x7f, v >> 7]);
        }
        case 'program':
            return Buffer.from([0xc0 | (ev.channel ?? 0), clamp(ev.program ?? 0, 0, 127)]);
        case 'tempo': {
            const t = ev.tempoUs ?? 500000;
            return Buffer.concat([
                Buffer.from([0xff, 0x51, 0x03]),
                Buffer.from([(t >> 16) & 0xff, (t >> 8) & 0xff, t & 0xff]),
            ]);
        }
        case 'trackName': {
            const b = Buffer.from(ev.text ?? '', 'utf8');
            return Buffer.concat([Buffer.from([0xff, 0x03]), encodeVarint(b.length), b]);
        }
        case 'text': {
            const b = Buffer.from(ev.text ?? '', 'utf8');
            return Buffer.concat([Buffer.from([0xff, 0x01]), encodeVarint(b.length), b]);
        }
        case 'endOfTrack':
            return Buffer.from([0xff, 0x2f, 0x00]);
        case 'timeSignature': {
            const nn = clamp(ev.numerator ?? 4, 1, 255);
            const dd = Math.max(0, Math.round(Math.log2(ev.denominator ?? 4)));
            return Buffer.concat([Buffer.from([0xff, 0x58, 0x04]), Buffer.from([nn, dd, 24, 8])]);
        }
        case 'unknownMeta': {
            const p = ev.payload ?? Buffer.alloc(0);
            return Buffer.concat([Buffer.from([0xff, ev.metaType ?? 0x7f]), encodeVarint(p.length), p]);
        }
        case 'sysex': {
            const p = ev.payload ?? Buffer.alloc(0);
            const status = p.length ? p[0] : 0xf0;
            return Buffer.concat([Buffer.from([status]), encodeVarint(Math.max(0, p.length - 1)), p.subarray(1)]);
        }
        default:
            return Buffer.from([]);
    }
}
/** 每轨有效事件的总 tick 跨度（不含 endOfTrack），用于估算时长 */
export function trackSpanTicks(track) {
    let max = 0;
    for (const ev of track.events) {
        if (ev.type !== 'endOfTrack' && ev.tick > max)
            max = ev.tick;
    }
    return max;
}
/** 查找 noteOn 对应的 noteOff：同轨、同通道、同音高、tick 紧随其后（不含自己） */
export function matchingNoteOff(track, noteOn) {
    if (noteOn.type !== 'noteOn')
        return undefined;
    for (const ev of track.events) {
        if (ev.type === 'noteOff' && ev !== noteOn &&
            ev.channel === noteOn.channel && ev.note === noteOn.note &&
            ev.tick > noteOn.tick)
            return ev;
    }
    return undefined;
}
/** 收集歌曲里所有 tempo 事件（按 tick 排序），缺省 500000µs（120BPM） */
export function tempoMap(song) {
    const out = [];
    for (const tr of song.tracks) {
        for (const ev of tr.events) {
            if (ev.type === 'tempo' && ev.tempoUs !== undefined)
                out.push({ tick: ev.tick, tempoUs: ev.tempoUs });
        }
    }
    out.sort((a, b) => a.tick - b.tick);
    return out;
}
/** 用 tempo map 计算歌曲实际时长（秒） */
export function songDurationSec(song) {
    const tempos = tempoMap(song); // 已按 tick 排序
    const maxTick = Math.max(...song.tracks.map(trackSpanTicks), 0);
    if (maxTick <= 0)
        return 0;
    // 区间分界：0 → 各 tempo 点（≤maxTick）→ maxTick
    const marks = [...new Set([0, ...tempos.map((t) => t.tick).filter((t) => t <= maxTick), maxTick])].sort((a, b) => a - b);
    let sec = 0;
    let ti = 0;
    let tempoUs = 500000; // 缺省 120BPM
    for (let i = 0; i + 1 < marks.length; i++) {
        // 双指针：tempos 已排序、marks 递增，ti 只前进 → 整体 O(n)，替代逐段线性扫描的 O(n²)
        while (ti < tempos.length && tempos[ti].tick <= marks[i])
            tempoUs = tempos[ti++].tempoUs;
        sec += ((marks[i + 1] - marks[i]) / song.tpq) * (tempoUs / 1_000_000);
    }
    return sec;
}