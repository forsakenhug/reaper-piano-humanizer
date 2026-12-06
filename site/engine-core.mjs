import { parseMidi, writeMidi } from 'midi-file';
import { lua, lauxlib, lualib, to_luastring } from 'fengari';

export const limits = Object.freeze({
  bytes: 2 * 1024 * 1024, tracks: 64, events: 120000, notes: 12000, seconds: 30 * 60,
});
export const profiles = Object.freeze([
  'romantic_virtuoso', 'classical', 'ballad', 'jazz', 'blues', 'bossa_nova',
  'pop', 'stride', 'ragtime', 'flamenco',
]);

const DEFAULT_TEMPO = 500000;
const MIDI_HEADER = 0x4d546864; // MThd
const MIDI_TRACK = 0x4d54726b; // MTrk
const LIMIT_MESSAGE = 'O arquivo MIDI ultrapassa o limite do editor.';

function fileBytes(value) {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  throw new TypeError('Escolha um arquivo MIDI.');
}

function validateHeader(bytes) {
  if (bytes.length > limits.bytes) throw new Error('O arquivo MIDI precisa ter até 2 MB.');
  if (bytes.length < 22) throw new Error('Arquivo MIDI inválido ou incompleto.');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint32(0) !== MIDI_HEADER || v.getUint32(4) !== 6) throw new Error('Este arquivo não é um MIDI padrão.');
  const format = v.getUint16(8), tracks = v.getUint16(10), division = v.getUint16(12);
  if (format > 1) throw new Error('São aceitos arquivos MIDI no formato 0 ou 1.');
  if (!tracks || tracks > limits.tracks || (format === 0 && tracks !== 1)) {
    throw new Error('Número de pistas MIDI inválido ou não suportado.');
  }
  if (!division || division > 0x7fff) throw new Error('Arquivos MIDI com base de tempo SMPTE não são suportados.');
  let offset = 14;
  for (let i = 0; i < tracks; i += 1) {
    if (offset + 8 > bytes.length || v.getUint32(offset) !== MIDI_TRACK) throw new Error('Pista MIDI inválida.');
    offset += 8 + v.getUint32(offset + 4);
    if (offset > bytes.length) throw new Error('Pista MIDI incompleta.');
  }
  if (offset !== bytes.length) throw new Error('O arquivo MIDI contém dados inesperados após a última pista.');
}

function tempoMap(markers, division) {
  const tempos = [{ tick: 0, seconds: 0, us: DEFAULT_TEMPO }];
  markers.sort((a, b) => a.tick - b.tick || a.track - b.track || a.index - b.index);
  for (const marker of markers) {
    const previous = tempos.at(-1);
    if (previous.tick === marker.tick) {
      previous.us = marker.us;
    } else {
      tempos.push({
        tick: marker.tick,
        seconds: previous.seconds + (marker.tick - previous.tick) * previous.us / (1e6 * division),
        us: marker.us,
      });
    }
  }
  const lookup = (key, value) => {
    let low = 0, high = tempos.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (tempos[mid][key] <= value) low = mid;
      else high = mid;
    }
    return tempos[low];
  };
  return {
    seconds(tick) {
      const p = lookup('tick', tick);
      return p.seconds + (tick - p.tick) * p.us / (1e6 * division);
    },
    ticks(seconds) {
      const p = lookup('seconds', seconds);
      return Math.round(p.tick + (seconds - p.seconds) * 1e6 * division / p.us);
    },
    bpm(tick) { return 60000000 / lookup('tick', tick).us; },
  };
}

function parse(value) {
  const bytes = fileBytes(value);
  validateHeader(bytes);
  let midi;
  try {
    midi = parseMidi(bytes);
  } catch {
    throw new Error('Não foi possível ler este arquivo MIDI.');
  }
  const { ticksPerBeat, format } = midi.header;
  const tempos = [], pairs = [], lanes = new Map(), endTicks = [];
  let eventCount = 0;
  const tracks = midi.tracks.map((events, track) => {
    const pending = new Map();
    let tick = 0;
    const timeline = events.map((event, index) => {
      eventCount += 1;
      if (eventCount > limits.events || !Number.isInteger(event.deltaTime) || event.deltaTime < 0) {
        throw new Error(LIMIT_MESSAGE);
      }
      tick += event.deltaTime;
      if (!Number.isSafeInteger(tick) || tick > 1000000000) throw new Error(LIMIT_MESSAGE);
      const pos = { event, index, tick };
      if (event.type === 'setTempo') {
        const us = event.microsecondsPerBeat;
        if (!Number.isInteger(us) || us < 1) throw new Error('Andamento MIDI inválido.');
        tempos.push({ track, index, tick, us });
      } else if (event.type === 'noteOn' || event.type === 'noteOff') {
        const { channel, noteNumber, velocity } = event;
        if (
          !Number.isInteger(channel) || channel < 0 || channel > 15 ||
          !Number.isInteger(noteNumber) || noteNumber < 0 || noteNumber > 127 ||
          !Number.isInteger(velocity) || velocity < 0 || velocity > 127
        ) throw new Error('Nota MIDI inválida.');
        const key = channel * 128 + noteNumber;
        let queue = pending.get(key);
        if (event.type === 'noteOn' && velocity > 0) {
          if (!queue) {
            queue = { starts: [], head: 0 };
            pending.set(key, queue);
          }
          queue.starts.push(pos);
        } else {
          if (!queue || queue.head >= queue.starts.length) throw new Error('O arquivo tem notas MIDI sem início.');
          const on = queue.starts[queue.head++];
          if (queue.head >= queue.starts.length) pending.delete(key);
          if (tick === on.tick) return pos; // Preserve zero-length events without trying to humanize them.
          const pair = { on, off: pos, track, pitch: noteNumber, chan: channel, vel: on.event.velocity, ambiguous: false };
          pairs.push(pair);
          if (pairs.length > limits.notes) throw new Error('O arquivo tem mais de 12.000 notas.');
          const lane = track * 2048 + key;
          if (!lanes.has(lane)) lanes.set(lane, []);
          lanes.get(lane).push(pair);
        }
      } else if (event.type === 'endOfTrack' && index !== events.length - 1) {
        throw new Error('Marcador de fim de pista MIDI inválido.');
      }
      return pos;
    });
    if (pending.size) throw new Error('O arquivo tem notas MIDI que não foram encerradas.');
    if (events.at(-1)?.type !== 'endOfTrack') throw new Error('O arquivo MIDI não contém o fim de uma pista.');
    endTicks.push(tick);
    return timeline;
  });
  if (!pairs.length) throw new Error('Não encontrei notas tocáveis neste arquivo MIDI.');
  const map = tempoMap(tempos, ticksPerBeat);
  if (map.seconds(Math.max(...endTicks)) > limits.seconds) throw new Error('O arquivo MIDI precisa ter até 30 minutos.');
  // For genuinely overlapping repeated pitches the MIDI format does not identify voices.
  // Keep those source timings rather than allowing an edit to change which release pairs up.
  for (const lane of lanes.values()) {
    lane.sort((a, b) => a.on.tick - b.on.tick || a.on.index - b.on.index);
    let latest;
    for (const pair of lane) {
      if (latest && pair.on.tick < latest.off.tick) latest.ambiguous = pair.ambiguous = true;
      if (!latest || pair.off.tick > latest.off.tick) latest = pair;
    }
  }
  pairs.sort((a, b) => a.on.tick - b.on.tick || a.pitch - b.pitch || a.track - b.track || a.on.index - b.on.index);
  const notes = pairs.map(p => ({
    t: map.seconds(p.on.tick), e: map.seconds(p.off.tick), pitch: p.pitch, vel: p.vel, chan: p.chan, track: p.track,
  }));
  // The Lua hand estimator analyzes simultaneity quadratically. Cap pathological stacks.
  for (let first = 0, last = 0; last < notes.length; last += 1) {
    while (notes[last].t - notes[first].t > 0.018) first += 1;
    if (last - first >= 128) throw new Error('Há notas demais tocando ao mesmo tempo neste MIDI.');
  }
  return { bytes, format, ticksPerBeat, tracks, pairs, lanes, map, notes, endTicks };
}

const durationOf = notes => notes.reduce((max, note) => Math.max(max, note.e), 0);
const publicInfo = m => ({
  notes: m.notes, duration: durationOf(m.notes), format: m.format, trackCount: m.tracks.length, ticksPerBeat: m.ticksPerBeat,
});
export function inspectMidi(value) { return publicInfo(parse(value)); }

const setNumber = (L, field, value) => {
  lua.lua_pushnumber(L, value);
  lua.lua_setfield(L, -2, to_luastring(field));
};
const getNumber = (L, index, field) => {
  lua.lua_getfield(L, index, to_luastring(field));
  const value = lua.lua_isnumber(L, -1) ? lua.lua_tonumber(L, -1) : undefined;
  lua.lua_pop(L, 1);
  return value;
};
const statFields = ['gestures', 'fast_gestures', 'max_shift_ms', 'notes', 'skipped', 'collisions'];
const blankStats = () => Object.fromEntries([...statFields, 'timingChanged', 'velocityChanged', 'durationChanged'].map(field => [field, 0]));

function runLua(luaSource, model, options) {
  const L = lauxlib.luaL_newstate();
  const expect = status => {
    if (status !== lua.LUA_OK) {
      // The embedded Lua is shipped by this project; MIDI data is never evaluated as code.
      throw new Error('Não foi possível aplicar a humanização a este MIDI.');
    }
  };
  try {
    for (const [name, lib] of [
      ['_G', lualib.luaopen_base], ['math', lualib.luaopen_math], ['table', lualib.luaopen_table],
    ]) {
      lauxlib.luaL_requiref(L, to_luastring(name), lib, 1);
      lua.lua_pop(L, 1);
    }
    for (const name of ['load', 'loadfile', 'dofile']) {
      lua.lua_pushnil(L);
      lua.lua_setglobal(L, to_luastring(name));
    }
    // Fengari uses 32-bit integers. The Park–Miller product needs a wider intermediate
    // while remaining exactly representable in IEEE doubles, as in the native engine.
    const browserSource = luaSource.replace('48271*x', '48271.0*x');
    expect(lauxlib.luaL_loadbuffer(L, to_luastring(browserSource), null, to_luastring('@Piano Humanizer.lua')));
    expect(lua.lua_pcall(L, 0, 1, 0));
    lua.lua_getfield(L, -1, to_luastring('perform'));
    lua.lua_createtable(L, model.notes.length, 0);
    model.notes.forEach((note, index) => {
      const pair = model.pairs[index];
      lua.lua_createtable(L, 0, 9);
      for (const key of ['t', 'e', 'pitch', 'vel', 'chan']) setNumber(L, key, note[key]);
      setNumber(L, 'qn', pair.on.tick / model.ticksPerBeat);
      setNumber(L, 'bpm', model.map.bpm(pair.on.tick));
      lua.lua_pushboolean(L, !pair.ambiguous);
      lua.lua_setfield(L, -2, to_luastring('target'));
      lua.lua_rawseti(L, -2, index + 1);
    });
    lua.lua_createtable(L, 0, 4);
    lua.lua_pushstring(L, to_luastring(options.profile));
    lua.lua_setfield(L, -2, to_luastring('profile'));
    setNumber(L, 'strength', options.strength);
    setNumber(L, 'seed', options.seed);
    setNumber(L, 'max_time', model.map.seconds(Math.max(...model.endTicks)));
    expect(lua.lua_pcall(L, 2, 2, 0));
    const stats = blankStats();
    for (const field of statFields) stats[field] = getNumber(L, -1, field) ?? 0;
    lua.lua_pop(L, 1);
    const revised = model.notes.map((note, index) => {
      lua.lua_rawgeti(L, -1, index + 1);
      const next = { ...note, t: getNumber(L, -1, 'nt'), e: getNumber(L, -1, 'ne'), vel: getNumber(L, -1, 'nv') };
      lua.lua_pop(L, 1);
      return next;
    });
    return { revised, stats };
  } finally {
    lua.lua_close(L);
  }
}

function countOverlaps(lanes, getTimes) {
  let count = 0;
  for (const lane of lanes.values()) {
    let release = -1;
    for (const pair of lane) {
      const { s, e } = getTimes(pair);
      if (s < release) count += 1;
      release = Math.max(release, e);
    }
  }
  return count;
}

function exportMidi(model, revised, stats, resolveOverlaps) {
  const changes = model.pairs.map((p, index) => {
    const n = revised[index], max = model.endTicks[p.track];
    const original = { p, s: p.on.tick, e: p.off.tick, vel: p.vel };
    if (![n.t, n.e, n.vel].every(Number.isFinite)) return original;
    const s = Math.min(max - 1, Math.max(0, model.map.ticks(n.t)));
    const e = Math.min(max, Math.max(s + 1, model.map.ticks(n.e)));
    return { p, s, e, vel: Math.min(127, Math.max(1, Math.round(n.vel))) };
  });
  const mapped = new Map(changes.map(change => [change.p, change]));
  // Rounding at low PPQ can introduce overlap after the Lua engine has resolved it.
  // Revert timing for the whole affected pitch lane when needed; retain its voicing.
  for (const lane of model.lanes.values()) {
    for (let j = 1; j < lane.length; j += 1) {
      const a = mapped.get(lane[j - 1]), b = mapped.get(lane[j]);
      if (a.s > b.s || (a.p.off.tick <= b.p.on.tick && a.e > b.s)) {
        for (const pair of lane) {
          const change = mapped.get(pair);
          change.s = pair.on.tick; change.e = pair.off.tick;
        }
        break;
      }
    }
  }
  if (resolveOverlaps) {
    for (const lane of model.lanes.values()) {
      let lastRelease = -1;
      for (let j = 0; j + 1 < lane.length; j += 1) {
        const change = mapped.get(lane[j]);
        const previous = mapped.get(lane[j - 1]);
        const next = mapped.get(lane[j + 1]);
        // Leave simultaneous voices intact. Also keep note-offs in FIFO order
        // when an unresolved stack spans across the proposed cutoff.
        if (change.s !== previous?.s && change.s < next.s && next.s < change.e && lastRelease < next.s) {
          change.e = next.s;
          change.releaseOrder = next.p.on.index - 0.5;
        }
        lastRelease = Math.max(lastRelease, change.e);
      }
    }
  }
  stats.overlapsBefore = countOverlaps(model.lanes, p => ({ s: p.on.tick, e: p.off.tick }));
  stats.overlapsAfter = countOverlaps(model.lanes, p => mapped.get(p));
  const replacements = model.tracks.map(() => new Map());
  const repairedNotes = [];
  const notes = changes.map(({ p, s, e, vel, releaseOrder }, index) => {
    if (s !== p.on.tick) stats.timingChanged += 1;
    if (e - s !== p.off.tick - p.on.tick) stats.durationChanged += 1;
    if (vel !== p.vel) stats.velocityChanged += 1;
    replacements[p.track].set(p.on.index, { tick: s, velocity: vel });
    if (releaseOrder !== undefined) repairedNotes.push(index);
    replacements[p.track].set(p.off.index, { tick: e, order: releaseOrder });
    return { ...model.notes[index], t: model.map.seconds(s), e: model.map.seconds(e), vel };
  });
  stats.max_shift_ms = notes.reduce((max, n, i) => Math.max(max, Math.abs(n.t - model.notes[i].t) * 1000), 0);
  const tracks = model.tracks.map((track, i) => {
    const timeline = track.map(pos => {
      const edit = replacements[i].get(pos.index);
      return { ...pos, tick: edit?.tick ?? pos.tick, velocity: edit?.velocity, order: edit?.order ?? pos.index };
    }).sort((a, b) => a.tick - b.tick || a.order - b.order);
    let last = 0;
    return timeline.map(pos => {
      const event = { ...pos.event, deltaTime: pos.tick - last };
      if (pos.velocity !== undefined) event.velocity = pos.velocity;
      last = pos.tick;
      return event;
    });
  });
  const bytes = Uint8Array.from(writeMidi({
    header: { format: model.format, ticksPerBeat: model.ticksPerBeat },
    tracks,
  }, { running: false }));
  stats.overlapsFixed = repairedNotes.length;
  return { bytes, notes, repairedNotes };
}

export function createMidiEngine(luaSource) {
  if (typeof luaSource !== 'string' || !luaSource.trim()) throw new Error('Motor de humanização não encontrado.');
  return {
    inspectMidi,
    humanizeMidi(value, { profile = 'ballad', strength = 0.65, seed = 2026, resolveOverlaps = false } = {}) {
      if (!profiles.includes(profile)) throw new Error('Perfil de humanização não reconhecido.');
      if (!Number.isFinite(strength) || strength < 0 || strength > 1.5) throw new Error('Intensidade inválida.');
      if (!Number.isInteger(seed) || seed < -2147483646 || seed > 2147483646) throw new Error('Seed inválida.');
      const model = parse(value);
      const unchanged = () => {
        const overlaps = countOverlaps(model.lanes, p => ({ s: p.on.tick, e: p.off.tick }));
        return {
          bytes: Uint8Array.from(model.bytes), notes: model.notes, originalNotes: model.notes, repairedNotes: [],
          duration: durationOf(model.notes),
          stats: { ...blankStats(), overlapsBefore: overlaps, overlapsAfter: overlaps, overlapsFixed: 0 },
        };
      };
      const repair = resolveOverlaps === true;
      if (strength === 0 && !repair) return unchanged();
      const { revised, stats } = strength === 0
        ? { revised: model.notes, stats: blankStats() }
        : runLua(luaSource, model, { profile, strength, seed });
      const { bytes, notes, repairedNotes } = exportMidi(model, revised, stats, repair);
      if (strength === 0 && repairedNotes.length === 0) return unchanged();
      return { bytes, notes, originalNotes: model.notes, duration: durationOf(notes), stats, repairedNotes };
    },
  };
}
