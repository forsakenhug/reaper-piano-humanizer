import test from 'node:test';
import assert from 'node:assert/strict';
import { createSamplePiano } from './sample-piano.mjs';

function createFakeAudioContext() {
  const createdSources = [];
  const createdGains = [];
  const ctx = {
    currentTime: 0,
    destination: { id: 'destination' },
    resumed: 0,
    async resume() {
      this.resumed += 1;
    },
    async decodeAudioData() {
      return { length: 44100, duration: 4.0 };
    },
    createDynamicsCompressor() {
      return {
        threshold: { value: 0 },
        ratio: { value: 1 },
        connect() {},
      };
    },
    createGain() {
      const gainNode = {
        gain: {
          value: 1,
          events: [],
          setValueAtTime(v, t) { this.events.push(['set', v, t]); },
          linearRampToValueAtTime(v, t) { this.events.push(['linear', v, t]); },
          exponentialRampToValueAtTime(v, t) { this.events.push(['exp', v, t]); },
          cancelAndHoldAtTime(t) { this.events.push(['cancelHold', t]); },
          cancelScheduledValues(t) { this.events.push(['cancel', t]); },
        },
        connected: false,
        connect() { this.connected = true; },
        disconnect() { this.connected = false; },
      };
      createdGains.push(gainNode);
      return gainNode;
    },
    createBufferSource() {
      const source = {
        buffer: null,
        playbackRate: { value: 1 },
        started: null,
        stopped: [],
        ended: false,
        onended: null,
        connect() {},
        disconnect() {},
        start(when, offset) {
          this.started = { when, offset };
        },
        stop(when) {
          this.stopped.push(when);
          if (!this.ended) {
            this.ended = true;
            queueMicrotask(() => this.onended?.());
          }
        },
      };
      createdSources.push(source);
      return source;
    },
  };
  return { ctx, createdSources, createdGains };
}

function matchesSimpleSelector(el, raw) {
  const sel = raw.trim().toLowerCase();
  if (!sel) return false;
  if (sel.startsWith('[') && sel.endsWith(']')) {
    return el.hasAttribute(sel.slice(1, -1));
  }
  return el.tagName.toLowerCase() === sel;
}

function createMockElement(id, tagName = 'DIV') {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const el = {
    id,
    tagName: String(tagName).toUpperCase(),
    parentElement: null,
    disabled: false,
    hidden: false,
    checked: false,
    value: '',
    max: '',
    title: '',
    textContent: '',
    clientWidth: 640,
    clientHeight: 240,
    width: 640,
    height: 240,
    children: [],
    classList: {
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) classes.delete(name);
          else classes.add(name);
        } else if (force) classes.add(name);
        else classes.delete(name);
      },
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
    setAttribute(name, val) { attrs.set(String(name).toLowerCase(), String(val)); },
    getAttribute(name) { return attrs.get(String(name).toLowerCase()) ?? null; },
    hasAttribute(name) { return attrs.has(String(name).toLowerCase()); },
    closest(selector) {
      const parts = String(selector).split(',');
      let cur = this;
      while (cur) {
        if (parts.some(part => matchesSimpleSelector(cur, part))) return cur;
        cur = cur.parentElement || null;
      }
      return null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    async trigger(type, event = {}) {
      for (const fn of listeners.get(type) || []) {
        await fn(event);
      }
    },
    replaceChildren(...nodes) { this.children = nodes; },
    getContext() {
      return {
        setTransform() {},
        clearRect() {},
        fillRect() {},
        setLineDash() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        stroke() {},
        roundRect() {},
        fill() {},
        fillText() {},
      };
    },
    click() {},
  };
  return el;
}

function createKeydownEvent(key, target) {
  return {
    key,
    target,
    defaultPrevented: false,
    repeat: false,
    isComposing: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    preventDefault() { this.defaultPrevented = true; },
  };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 15));

test('sample piano enforces same-origin directory and warms only needed non-drum roots', async () => {
  const prevLocation = globalThis.location;
  const prevFetch = globalThis.fetch;
  const fetched = [];

  globalThis.location = new URL('https://studio.example/app/');
  globalThis.fetch = async url => {
    fetched.push(String(url));
    return { ok: true, async arrayBuffer() { return new ArrayBuffer(8); } };
  };

  try {
    const { ctx, createdSources } = createFakeAudioContext();

    assert.throws(
      () => createSamplePiano(ctx, ctx.destination, { baseUrl: 'https://evil.example/piano/' }),
      /same website/i,
    );
    assert.throws(
      () => createSamplePiano(ctx, ctx.destination, { baseUrl: 'https://studio.example/piano' }),
      /same website/i,
    );

    const piano = createSamplePiano(ctx, ctx.destination, { baseUrl: 'https://studio.example/app/piano/' });
    await piano.ready([
      { pitch: 60, chan: 0, vel: 80 },
      { pitch: 61, chan: 0, vel: 90 },
      { pitch: 36, chan: 9, vel: 100 }, // percussion channel must be ignored
    ]);

    assert.deepEqual(
      fetched.sort(),
      [
        'https://studio.example/app/piano/60-12.mp3',
        'https://studio.example/app/piano/60-6.mp3',
      ],
    );

    // Drum channel and tiny notes produce no voice
    assert.equal(piano.voice({ pitch: 60, chan: 9, vel: 80 }, 0.1, 0.5), null);
    assert.equal(piano.voice({ pitch: 60, chan: 0, vel: 80 }, 0.1, 0.005), null);

    // Mid-note offset (e.g. switching A/B while a note is sustaining) scales by playbackRate
    const handle = piano.voice({ pitch: 62, chan: 0, vel: 80 }, 1.0, 0.8, { offset: 0.25 });
    assert(handle, 'expected a playable voice handle');
    assert.equal(createdSources.length, 2);
    const expectedBend = 2 ** ((62 - 60) / 12);
    for (const src of createdSources) {
      assert.equal(src.started.when, 1.0);
      assert(Math.abs(src.started.offset - 0.25 * expectedBend) < 1e-9);
    }

    ctx.currentTime = 1.2;
    handle.stop(1.2);
    await handle.ended;
    for (const src of createdSources) {
      assert(src.stopped.some(t => Math.abs(t - 1.235) < 1e-6));
    }
  } finally {
    globalThis.location = prevLocation;
    globalThis.fetch = prevFetch;
  }
});

async function setupStudioHarness(testTag) {
  const prevGlobals = {
    document: globalThis.document,
    window: globalThis.window,
    Worker: globalThis.Worker,
    ResizeObserver: globalThis.ResizeObserver,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    fetch: globalThis.fetch,
    location: globalThis.location,
    devicePixelRatio: globalThis.devicePixelRatio,
  };

  const tagById = {
    monitor: 'SECTION',
    file: 'INPUT',
    profile: 'SELECT',
    intensity: 'INPUT',
    seed: 'INPUT',
    seek: 'INPUT',
    repair: 'INPUT',
    zoom: 'SELECT',
    before: 'BUTTON',
    after: 'BUTTON',
    play: 'BUTTON',
    run: 'BUTTON',
    demo: 'BUTTON',
    download: 'BUTTON',
    roll: 'CANVAS',
  };
  const ids = [
    'monitor', 'file', 'drop', 'demo', 'file-name', 'profile', 'intensity', 'amount', 'seed', 'run',
    'roll', 'roll-empty', 'before', 'after', 'play', 'seek', 'elapsed', 'total', 'stats',
    'st-onsets', 'st-velocity', 'st-shift', 'st-overlap', 'repair', 'zoom', 'status', 'download',
  ];
  const elements = Object.fromEntries(ids.map(id => [id, createMockElement(id, tagById[id] || 'DIV')]));
  elements.profile.value = 'ballad';
  elements.intensity.value = '80';
  elements.seed.value = '2026';
  elements.zoom.value = '3';
  elements.zoom.parentElement = elements.monitor;
  elements.seek.parentElement = elements.monitor;

  const originalNotes = [
    { t: 0.0, e: 1.5, pitch: 60, vel: 72, chan: 0, track: 0 },
    { t: 1.6, e: 2.5, pitch: 64, vel: 72, chan: 0, track: 0 },
  ];
  const humanizedNotes = [
    { t: 0.04, e: 1.52, pitch: 60, vel: 88, chan: 0, track: 0 },
    { t: 1.58, e: 2.55, pitch: 64, vel: 64, chan: 0, track: 0 },
  ];

  const { ctx, createdSources } = createFakeAudioContext();
  let sampleFetchDelay = false;
  let releasePendingFetches = [];

  class FakeWorker {
    postMessage({ id, action }) {
      queueMicrotask(() => {
        if (action === 'inspect') {
          this.onmessage?.({ data: { id, payload: { notes: originalNotes, duration: 2.5 } } });
        } else if (action === 'humanize') {
          this.onmessage?.({
            data: {
              id,
              payload: {
                bytes: new Uint8Array([1, 2, 3]),
                notes: humanizedNotes,
                originalNotes,
                duration: 2.55,
                stats: { timingChanged: 2, velocityChanged: 2, max_shift_ms: 40, overlapsBefore: 0, overlapsAfter: 0, overlapsFixed: 0 },
              },
            },
          });
        }
      });
    }
    terminate() {}
  }

  let rafId = 0;
  const rafTimers = new Map();
  globalThis.location = new URL(import.meta.url);
  globalThis.devicePixelRatio = 1;
  globalThis.Worker = FakeWorker;
  globalThis.ResizeObserver = class { observe() {} };
  globalThis.requestAnimationFrame = cb => {
    const id = ++rafId;
    const handle = setTimeout(() => {
      rafTimers.delete(id);
      cb(performance.now());
    }, 5);
    rafTimers.set(id, handle);
    return id;
  };
  globalThis.cancelAnimationFrame = id => {
    const handle = rafTimers.get(id);
    if (handle) {
      clearTimeout(handle);
      rafTimers.delete(id);
    }
  };
  globalThis.document = {
    baseURI: import.meta.url,
    getElementById: id => elements[id],
    createElement: tag => createMockElement('', tag),
    createTextNode: text => ({ textContent: text }),
  };
  globalThis.window = { AudioContext: function FakeAC() { return ctx; } };
  globalThis.fetch = async url => {
    const href = String(url);
    if (href.endsWith('.mp3') && sampleFetchDelay) {
      await new Promise(resolve => releasePendingFetches.push(resolve));
    }
    return { ok: true, async arrayBuffer() { return new ArrayBuffer(16); } };
  };

  await import(`./studio.mjs?test=${testTag}`);

  return {
    elements,
    ctx,
    createdSources,
    setSampleFetchDelay(enabled) { sampleFetchDelay = enabled; },
    flushPendingFetches() {
      for (const resume of releasePendingFetches) resume();
      releasePendingFetches = [];
    },
    cleanup() {
      for (const handle of rafTimers.values()) clearTimeout(handle);
      rafTimers.clear();
      Object.assign(globalThis, prevGlobals);
    },
  };
}

test('studio A/B playback preserves playhead position, swaps note streams, and cancels stale loads', async () => {
  const harness = await setupStudioHarness('ab-playback');
  const { elements, ctx, createdSources } = harness;

  try {
    // Initial state: transport and A/B switches disabled before loading MIDI
    assert.equal(elements.before.disabled, true);
    assert.equal(elements.after.disabled, true);
    assert.equal(elements.play.disabled, true);

    // Load built-in demo (which also runs humanization and activates 'after')
    await elements.demo.trigger('click');
    await flush();

    assert.equal(elements.before.disabled, false);
    assert.equal(elements.after.disabled, false);
    assert.equal(elements.before.getAttribute('aria-pressed'), 'false');
    assert.equal(elements.after.getAttribute('aria-pressed'), 'true');

    // Switching A/B while paused updates active mode without starting audio
    await elements.before.trigger('click');
    assert.equal(elements.before.getAttribute('aria-pressed'), 'true');
    assert.equal(elements.after.getAttribute('aria-pressed'), 'false');
    assert.equal(createdSources.length, 0);

    // Start playback on 'before' at t=0
    ctx.currentTime = 10.0;
    await elements.play.trigger('click');
    await flush();
    const sourcesBeforeSwitch = createdSources.length;
    assert(sourcesBeforeSwitch > 0, 'expected voices scheduled in before mode');

    // Advance playhead by 0.5s and switch to 'after' mid-playback
    ctx.currentTime = 10.525;
    await elements.after.trigger('click');
    await flush();

    // Previous voices must have been stopped on A/B switch
    for (let i = 0; i < sourcesBeforeSwitch; i++) {
      assert(createdSources[i].stopped.length > 0, 'previous version voice must stop on A/B toggle');
    }

    // Playhead stays around 0.5s (not reset to 0) and schedules version B with mid-note offset
    assert.equal(elements.after.getAttribute('aria-pressed'), 'true');
    const posAfterSwitch = Number(elements.seek.value);
    assert(posAfterSwitch >= 0.45 && posAfterSwitch <= 0.65, `expected preserved playhead near 0.5s, got ${posAfterSwitch}`);

    const afterSources = createdSources.slice(sourcesBeforeSwitch);
    assert(afterSources.length > 0, 'expected new voices scheduled after switching to B');
    assert(afterSources.some(s => s.started && s.started.offset > 0.3), 'sustaining note in B should resume mid-note');

    // Seek mid-playback stops active voices and jumps to requested position
    const sourcesBeforeSeek = createdSources.length;
    elements.seek.value = '1.65';
    await elements.seek.trigger('input');
    await flush();
    assert(Number(elements.seek.value) >= 1.6);
    assert(createdSources.length > sourcesBeforeSeek, 'expected voices scheduled after seek');

    // Pause stops playback cleanly
    await elements.play.trigger('click');
    const sourcesAfterPause = createdSources.length;
    await flush();
    assert.equal(createdSources.length, sourcesAfterPause);

    // Rapid cancel while audio is still loading should not start stale playback
    harness.setSampleFetchDelay(true);
    const startPromise = elements.play.trigger('click');
    await elements.before.trigger('click'); // invalidates playbackTicket while loading
    harness.flushPendingFetches();
    harness.setSampleFetchDelay(false);
    await startPromise;
    await flush();
    assert.equal(elements.before.getAttribute('aria-pressed'), 'true');
  } finally {
    harness.cleanup();
  }
});

test('pressing A while focused on an editable field does not toggle between Original and Humanized', async () => {
  const harness = await setupStudioHarness('ab-shortcut-editable');
  const { elements, createdSources } = harness;

  try {
    await elements.demo.trigger('click');
    await flush();
    assert.equal(elements.after.getAttribute('aria-pressed'), 'true');
    assert.equal(elements.before.getAttribute('aria-pressed'), 'false');

    const textInput = createMockElement('custom-input', 'INPUT');
    textInput.parentElement = elements.monitor;

    const textarea = createMockElement('notes-area', 'TEXTAREA');
    textarea.parentElement = elements.monitor;

    const editableBox = createMockElement('editable-box', 'DIV');
    editableBox.setAttribute('contenteditable', 'true');
    editableBox.parentElement = elements.monitor;

    const editableChild = createMockElement('editable-child', 'SPAN');
    editableChild.parentElement = editableBox;

    const editableTargets = [
      ['range input (#seek)', elements.seek],
      ['text input', textInput],
      ['select (#zoom)', elements.zoom],
      ['textarea', textarea],
      ['contenteditable container', editableBox],
      ['child inside contenteditable', editableChild],
    ];

    for (const [label, target] of editableTargets) {
      for (const key of ['a', 'A']) {
        const event = createKeydownEvent(key, target);
        await elements.monitor.trigger('keydown', event);
        assert.equal(event.defaultPrevented, false, `pressing ${key} in ${label} must not be prevented`);
        assert.equal(elements.after.getAttribute('aria-pressed'), 'true', `pressing ${key} in ${label} must keep Humanized active`);
        assert.equal(elements.before.getAttribute('aria-pressed'), 'false', `pressing ${key} in ${label} must not switch to Original`);
      }
    }

    // Also verify when starting on Original: editable targets must not toggle to Humanized
    await elements.before.trigger('click');
    assert.equal(elements.before.getAttribute('aria-pressed'), 'true');
    assert.equal(elements.after.getAttribute('aria-pressed'), 'false');

    for (const [label, target] of editableTargets) {
      for (const key of ['a', 'A']) {
        const event = createKeydownEvent(key, target);
        await elements.monitor.trigger('keydown', event);
        assert.equal(event.defaultPrevented, false, `pressing ${key} in ${label} must not be prevented`);
        assert.equal(elements.before.getAttribute('aria-pressed'), 'true', `pressing ${key} in ${label} must keep Original active`);
        assert.equal(elements.after.getAttribute('aria-pressed'), 'false', `pressing ${key} in ${label} must not switch to Humanized`);
      }
    }

    assert.equal(createdSources.length, 0);
  } finally {
    harness.cleanup();
  }
});

test('pressing A in the player toggles both versions without moving the playhead', async () => {
  const harness = await setupStudioHarness('ab-shortcut-playhead');
  const { elements, createdSources } = harness;
  try {
    await elements.demo.trigger('click');
    await flush();
    assert.equal(elements.after.getAttribute('aria-pressed'), 'true');

    elements.seek.value = '3';
    await elements.seek.trigger('input');
    assert.equal(Number(elements.seek.value), 3);

    for (const active of ['before', 'after']) {
      const inactive = active === 'before' ? 'after' : 'before';
      const event = createKeydownEvent('a', elements.monitor);
      await elements.monitor.trigger('keydown', event);
      assert.equal(event.defaultPrevented, true);
      assert.equal(elements[active].getAttribute('aria-pressed'), 'true');
      assert.equal(elements[inactive].getAttribute('aria-pressed'), 'false');
      assert.equal(Number(elements.seek.value), 3);
    }
    assert.equal(createdSources.length, 0, 'A/B while paused must not start playback');
  } finally {
    harness.cleanup();
  }
});
