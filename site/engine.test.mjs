import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMidi, writeMidi } from 'midi-file';
import { createMidiEngine, inspectMidi } from './engine-core.mjs';

const file = relative => readFileSync(new URL(relative, import.meta.url));
const base = file('../demo/Before.mid');
const { humanizeMidi } = createMidiEngine(file('../Piano Humanizer.lua').toString('utf8'));
const asMidi = (tracks, format = 1) => Uint8Array.from(writeMidi({header: {format, ticksPerBeat: 480}, tracks}));
const end = {type: 'endOfTrack', deltaTime: 0, meta: true};
const on = (noteNumber, channel, deltaTime, velocity = 70) => ({type: 'noteOn', deltaTime, noteNumber, channel, velocity});
const off = (noteNumber, channel, deltaTime) => ({type: 'noteOff', deltaTime, noteNumber, channel, velocity: 0});
const tempo = (microsecondsPerBeat, deltaTime) => ({type: 'setTempo', deltaTime, microsecondsPerBeat, meta: true});
const pedal = (channel, value, deltaTime) => ({type: 'controller', deltaTime, channel, controllerType: 64, value});
const notesIdentity = notes => notes.map(n => [n.track, n.chan, n.pitch].join(':')).sort();
const nonNotes = bytes => parseMidi(bytes).tracks.map(track => {
  let tick = 0;
  return track.flatMap(({ deltaTime, ...event }) => {
    tick += deltaTime;
    if (event.type === 'noteOn' || event.type === 'noteOff') return [];
    return [{ tick, ...event }];
  });
});

test('real demo: running the Lua engine changes timing and velocity, deterministically', () => {
  const initial = inspectMidi(base);
  assert.equal(initial.notes.length, 32);
  const options = { profile: 'ballad', strength: 0.65, seed: 2026 };
  const output = humanizeMidi(base, options);
  assert(output.bytes instanceof Uint8Array);
  assert.deepEqual(output.bytes, humanizeMidi(base, options).bytes);
  assert.deepEqual(output.originalNotes, initial.notes);
  assert(output.stats.timingChanged > 0 && output.stats.velocityChanged > 0);
  assert(output.stats.max_shift_ms > 0);
  assert(output.notes.every(n => n.e > n.t && n.t >= 0 && n.vel >= 1 && n.vel <= 127));
  const restored = inspectMidi(output.bytes);
  assert.deepEqual(notesIdentity(restored.notes), notesIdentity(initial.notes));
  assert.deepEqual(nonNotes(output.bytes), nonNotes(base));
});

test('format 1: uses tempo from conductor track and preserves CC64 and MIDI channels', () => {
  const src = asMidi([
    [tempo(500000, 0), tempo(1000000, 480), {...end, deltaTime: 960}],
    [pedal(3, 127, 0), on(60, 3, 0), off(60, 3, 480), on(64, 3, 0), off(64, 3, 480), pedal(3, 0, 0), end],
    [{type:'programChange', deltaTime:0, channel:5, programNumber:0}, on(48, 5, 0), off(48, 5, 960), end],
  ]);
  const info = inspectMidi(src);
  assert.equal(info.format, 1);
  assert.equal(info.trackCount, 3);
  assert.equal(info.duration, 1.5);
  const second = info.notes.find(n => n.pitch === 64);
  assert.deepEqual([second.t, second.e, second.track, second.chan], [0.5, 1.5, 1, 3]);
  const out = humanizeMidi(src, {profile:'romantic_virtuoso', strength:1.35, seed:2026});
  assert.deepEqual(nonNotes(out.bytes), nonNotes(src));
  assert.deepEqual(notesIdentity(inspectMidi(out.bytes).notes), notesIdentity(info.notes));
});

test('zero intensity is byte-identical, malformed files and unsupported timings fail', () => {
  const out = humanizeMidi(base, {strength:0});
  assert.deepEqual(out.bytes, Uint8Array.from(base));
  assert.deepEqual(out.notes, out.originalNotes);
  assert.throws(() => inspectMidi(base.subarray(0, -3)), /incompleta|inválido/i);
  const smpte = Uint8Array.from(base);
  smpte[12] = 0xe7;
  assert.throws(() => inspectMidi(smpte), /SMPTE/);
  assert.throws(() => humanizeMidi(base, {profile:'not-a-profile'}), /Perfil/);
  assert.throws(() => humanizeMidi(base, {strength:Infinity}), /Intensidade/);
  assert.throws(() => inspectMidi(asMidi([[on(60, 0, 0), end]], 0)), /encerradas/);
  assert.throws(() => inspectMidi(asMidi([[end]], 0)), /notas tocáveis/);
});

test('existing overlaps retain timing and same-pitch repeats remain readable', () => {
  const src = asMidi([[
    on(60, 0, 0), on(60, 0, 120), off(60, 0, 120), off(60, 0, 120), on(60, 0, 0),
    off(60, 0, 120), {...end,deltaTime:600},
  ]], 0);
  const info = inspectMidi(src);
  const out = humanizeMidi(src, {seed:2026});
  const read = inspectMidi(out.bytes);
  assert.deepEqual(read.notes.slice(0,2), info.notes.slice(0,2));
  assert.equal(read.notes.length, 3);
  assert(read.notes[2].t >= read.notes[1].e);
});

test('explicit zero-intensity repair only cuts the earlier release in the same track, channel and pitch', () => {
  const src = asMidi([
    [tempo(500000, 0), {...end, deltaTime: 400}],
    [on(60, 0, 0), on(64, 0, 0), on(60, 1, 0), pedal(0, 127, 120), on(60, 0, 0, 90),
      off(60, 0, 120), off(64, 0, 0), off(60, 1, 0), pedal(0, 0, 120), off(60, 0, 0), end],
    [on(60, 0, 20), off(60, 0, 300), end],
  ]);
  const disabled = humanizeMidi(src, {strength:0, resolveOverlaps:false});
  assert.deepEqual(disabled.bytes, src);
  assert.equal(disabled.stats.overlapsBefore, 1);
  assert.equal(disabled.stats.overlapsAfter, 1);
  const repaired = humanizeMidi(src, {strength:0, resolveOverlaps:true});
  assert.deepEqual([repaired.stats.overlapsBefore, repaired.stats.overlapsAfter, repaired.stats.overlapsFixed], [1, 0, 1]);
  assert.equal(repaired.stats.timingChanged, 0);
  assert.equal(repaired.stats.velocityChanged, 0);
  assert.equal(repaired.stats.durationChanged, 1);
  assert.deepEqual(repaired.repairedNotes, [0]);
  assert.equal(repaired.notes[0].e, repaired.notes.find(n => n.vel === 90).t);
  assert.deepEqual(repaired.notes.slice(1), repaired.originalNotes.slice(1));
  assert.deepEqual(inspectMidi(repaired.bytes).notes, repaired.notes);
  assert.deepEqual(nonNotes(repaired.bytes), nonNotes(src));
});

test('simultaneous same-pitch attacks are reported and left intact', () => {
  const src = asMidi([[on(60, 0, 0), on(60, 0, 0, 95), off(60, 0, 480), off(60, 0, 20), end]], 0);
  const out = humanizeMidi(src, {strength:0, resolveOverlaps:true});
  assert.deepEqual(out.bytes, src);
  assert.deepEqual(out.notes, out.originalNotes);
  assert.deepEqual([out.stats.overlapsBefore, out.stats.overlapsAfter, out.stats.overlapsFixed], [1, 1, 0]);
  assert.deepEqual(out.repairedNotes, []);
});
