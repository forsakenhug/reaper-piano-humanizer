// Web Audio sampler. Samples are same-origin and are loaded only on demand.
const ROOTS = Object.freeze([21, 30, 39, 45, 54, 60, 66, 72, 78, 84, 90, 96, 102, 108]);
const LAYERS = Object.freeze([6, 12]);
const FETCH_LIMIT = 6;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function nearestRoot(pitch) {
  return ROOTS.reduce((best, candidate) =>
    Math.abs(pitch - candidate) < Math.abs(pitch - best) ? candidate : best);
}

export function createSamplePiano(context, output, { baseUrl = new URL('./piano/', document.baseURI) } = {}) {
  const directory = new URL(baseUrl, location.href);
  if (directory.origin !== location.origin || !directory.pathname.endsWith('/')) {
    throw new Error('Piano samples must be served from the same website.');
  }

  const buffers = new Map();
  const pending = new Map();
  const queue = [];
  let inFlight = 0;

  function flushQueue() {
    while (inFlight < FETCH_LIMIT && queue.length) {
      const run = queue.shift();
      inFlight += 1;
      // run resolves rather than throws; failures are handled by the pending caller.
      void run().finally(() => {
        inFlight -= 1;
        flushQueue();
      });
    }
  }

  function getSample(root, layer) {
    const key = root + '-' + layer;
    if (buffers.has(key)) return Promise.resolve(buffers.get(key));
    if (pending.has(key)) return pending.get(key);

    const task = new Promise((resolve, reject) => {
      queue.push(async () => {
        try {
          const response = await fetch(new URL(key + '.mp3', directory), {
            mode: 'same-origin', credentials: 'omit', redirect: 'error',
          });
          if (!response.ok) throw new Error('Piano sample could not be downloaded.');
          const audio = await context.decodeAudioData(await response.arrayBuffer());
          if (!audio.length) throw new Error('Piano sample is empty.');
          buffers.set(key, audio);
          resolve(audio);
        } catch (error) {
          reject(error);
        }
      });
    }).finally(() => pending.delete(key));
    pending.set(key, task);
    flushQueue();
    return task;
  }

  // Optionally warm only the range used by the current MIDI for a quicker first play.
  // With no argument the full keyboard is prepared once.
  function ready(notes) {
    const used = notes
      ? new Set(Array.from(notes).filter(n => Number.isFinite(n.pitch) && n.chan !== 9).map(n => nearestRoot(n.pitch)))
      : ROOTS;
    return Promise.all(Array.from(used, root => LAYERS.map(layer => getSample(root, layer))).flat()).then(() => {});
  }

  function voice(note, startsAt, duration, { offset = 0 } = {}) {
    if (!Number.isFinite(note?.pitch) || !Number.isFinite(startsAt) || !Number.isFinite(duration) ||
        !Number.isFinite(offset) || duration <= 0.008 || note.chan === 9) return null;
    const pitch = clamp(note.pitch, 0, 127);
    const root = nearestRoot(pitch);
    const bend = 2 ** ((pitch - root) / 12);
    const sampleOffset = Math.max(0, offset) * bend;
    const velocity = clamp(Number.isFinite(note.vel) ? note.vel : 70, 1, 127);
    const mix = clamp((velocity - 55) / 47, 0, 1);
    const gains = [Math.cos(mix * Math.PI / 2), Math.sin(mix * Math.PI / 2)];
    const available = LAYERS.map((layer, i) => ({
      buffer: buffers.get(root + '-' + layer), weight: gains[i],
    })).filter(({ buffer, weight }) => buffer && buffer.duration > sampleOffset + 0.01 && weight > 0.002);
    if (!available.length) return null;

    const start = Math.max(context.currentTime, startsAt);
    const level = 0.48 * (velocity / 127) ** 1.15;
    const release = pitch < 48 ? 0.24 : pitch < 76 ? 0.17 : 0.12;
    const startRelease = start + duration;
    const endRelease = startRelease + release;
    const voiceGain = context.createGain();
    const outputLevel = voiceGain.gain;
    outputLevel.setValueAtTime(0.00001, start);
    outputLevel.linearRampToValueAtTime(level, start + 0.004);
    outputLevel.setValueAtTime(level, startRelease);
    outputLevel.exponentialRampToValueAtTime(0.00001, endRelease);
    voiceGain.connect(output);

    let resolveEnded;
    const ended = new Promise(resolve => { resolveEnded = resolve; });
    let remaining = available.length;
    let disposed = false;
    const sources = available.map(({ buffer, weight }) => {
      const source = context.createBufferSource();
      const layerGain = context.createGain();
      layerGain.gain.value = weight;
      source.buffer = buffer;
      source.playbackRate.value = bend;
      source.connect(layerGain);
      layerGain.connect(voiceGain);
      source.onended = () => {
        source.disconnect();
        layerGain.disconnect();
        remaining -= 1;
        if (!remaining) {
          disposed = true;
          voiceGain.disconnect();
          resolveEnded();
        }
      };
      source.start(start, sampleOffset);
      source.stop(endRelease);
      return source;
    });

    function stop(when = context.currentTime) {
      if (disposed) return;
      const at = Math.max(context.currentTime, when);
      if (at >= endRelease) return;
      const stopAt = at < start ? at : Math.min(endRelease, at + 0.035);
      if (at >= start) {
        if (typeof outputLevel.cancelAndHoldAtTime === 'function') outputLevel.cancelAndHoldAtTime(at);
        else {
          outputLevel.cancelScheduledValues(at);
          outputLevel.setValueAtTime(level, at);
        }
        outputLevel.linearRampToValueAtTime(0, stopAt);
      }
      for (const source of sources) {
        try { source.stop(stopAt); } catch { /* This layer has already ended. */ }
      }
    }

    return { stop, ended };
  }
  return { ready, voice };
}
