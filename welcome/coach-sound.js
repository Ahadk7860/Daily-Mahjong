// Sounds for "Choose your coach" on /welcome/.
//
// Like the table sounds (play/sound.js), nothing is downloaded: each sound is synthesised in the
// page with Web Audio, so there are no files to load and nothing shifts while they arrive. Audio
// stays locked until the player's first tap, click or key press (browser autoplay rules), and is
// never started by the page on its own.
//
//   hover    a light wooden tick when the mouse moves onto a coach (mouse only, not with reduced motion)
//   pick     two tiles knocked together, then the coach's own short cue (see CUES)
//   confirm  a tile set down and a small rising chime, on Continue
//
// Sound on/off is the same switch as the table and Settings (localStorage 'mahjong-muted').
// On iPhone the page asks for an "ambient" audio session, so the ring/silent switch mutes it.

export const MUTED_KEY = 'mahjong-muted';

// Pentatonic notes (Hz) so every cue sounds at home next to the others.
const N = { C3: 130.81, G3: 196, C4: 261.63, D4: 293.66, E4: 329.63, G4: 392, A4: 440, C5: 523.25, D5: 587.33, E5: 659.25,
  G5: 783.99, A5: 880, C6: 1046.5, D6: 1174.66, E6: 1318.51, G6: 1567.98 };

// One short cue per coach, matched to how they talk (welcome-model.js COACHES).
//   [instrument, note, start (s), level]
export const CUES = {
  mei: [['wood', N.G4, 0, 1], ['wood', N.A4, 0.11, 0.9], ['wood', N.D5, 0.22, 0.85]],   // warm, kindly: a soft wooden lilt
  wong: [['bell', N.C4, 0, 1]],                                                          // patient: one deep temple bell
  kai: [['tick', N.E6, 0, 0.9], ['tick', N.G6, 0.06, 0.9], ['tick', N.D6, 0.12, 0.8], ['tick', N.G6, 0.18, 1]], // abacus beads
  jade: [['glass', N.E5, 0, 0.9], ['glass', N.A5, 0.16, 0.8]],                          // gentle: two soft glass chimes
  ruby: [['bright', N.D5, 0, 0.9], ['bright', N.A5, 0.09, 1]],                          // confident: a bright double strike
  lau: [['fish', N.G3, 0, 1], ['fish', N.G3, 0.17, 0.75], ['bowl', N.E4, 0.32, 0.7]],    // wooden fish knocks, then a singing bowl
};

const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const prefers = (q) => { try { return matchMedia(q).matches; } catch { return false; } };

/** True when the player has turned sound off (here, at the table or in Settings). */
export const isMuted = () => read(MUTED_KEY) === 'true';

let ctx = null;
let master = null;
let lastHover = -1e9;

function unlock() {
  if (isMuted()) return;
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC) return;
  if (!ctx) {
    // iPhone: respect the ring/silent switch and let other audio keep playing.
    try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch { /* older Safari */ }
    try { ctx = new AC({ latencyHint: 'interactive' }); } catch { ctx = new AC(); }
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.002; comp.release.value = 0.15;
    master = ctx.createGain();
    master.gain.value = 0.32;                                  // quiet: these sit under the page, not over it
    master.connect(comp).connect(ctx.destination);
    // Older iOS only unlocks after something plays inside the gesture: a silent blip.
    const blip = ctx.createBufferSource();
    blip.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    blip.connect(ctx.destination); blip.start(0);
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
}

const ready = () => ctx && ctx.state === 'running' && !isMuted() && !document.hidden;

// ---- Building blocks ----
function tone(at, freq, level, decay, { type = 'sine', attack = 0.002, out = master, detune = 0 } = {}) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq; o.detune.value = detune;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(level, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay * 6);
  o.connect(g).connect(out);
  o.start(at); o.stop(at + attack + decay * 6 + 0.02);
}
let noiseBuf = null;
function burst(at, freq, q, level, decay) {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.05), ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(level, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + decay * 6);
  s.connect(f).connect(g).connect(master);
  s.start(at); s.stop(at + Math.min(0.05, decay * 6 + 0.01));
}
const R = (a, b) => a + Math.random() * (b - a);

// A tile knocking another tile (the table's "clack", shorter and softer).
function clack(at, level = 1) {
  const k = R(0.96, 1.04);
  tone(at, 1900 * k, 0.35 * level, 0.0016);
  tone(at, 3100 * k, 0.28 * level, 0.0011);
  tone(at, 4700 * k, 0.16 * level, 0.0007);
  burst(at, 4600, 1.2, 0.5 * level, 0.0007);
}
// A tile set down on wood.
function setDown(at, level = 1) {
  tone(at, 130, 0.5 * level, 0.004);
  tone(at, 560, 0.28 * level, 0.0025);
  tone(at, 960, 0.16 * level, 0.0016);
  burst(at, 3000, 1.2, 0.45 * level, 0.0006);
}

const INSTRUMENTS = {
  wood: (at, f, lv) => { tone(at, f, 0.5 * lv, 0.03); tone(at, f * 4, 0.12 * lv, 0.006); burst(at, f * 6, 3, 0.12 * lv, 0.001); },
  bell: (at, f, lv) => {
    [[1, 0.45, 0.16], [2.76, 0.16, 0.08], [5.4, 0.07, 0.04], [0.5, 0.18, 0.2]].forEach(([m, l, d]) => tone(at, f * m, l * lv, d, { attack: 0.004 }));
    burst(at, 2400, 2, 0.1 * lv, 0.001);
  },
  tick: (at, f, lv) => { tone(at, f, 0.42 * lv, 0.008); burst(at, f * 2, 4, 0.3 * lv, 0.0008); },
  glass: (at, f, lv) => { tone(at, f, 0.3 * lv, 0.09, { attack: 0.012 }); tone(at, f * 2.01, 0.08 * lv, 0.05, { attack: 0.012 }); tone(at, f, 0.12 * lv, 0.09, { attack: 0.012, detune: 7 }); },
  bright: (at, f, lv) => { tone(at, f, 0.32 * lv, 0.07, { type: 'triangle' }); tone(at, f * 2.4, 0.1 * lv, 0.03); burst(at, 5200, 2, 0.14 * lv, 0.0008); },
  fish: (at, f, lv) => { tone(at, f * 2.2, 0.4 * lv, 0.012); tone(at, f * 5.1, 0.15 * lv, 0.005); burst(at, 1400, 2.5, 0.25 * lv, 0.0015); },
  bowl: (at, f, lv) => { tone(at, f, 0.18 * lv, 0.16, { attack: 0.03 }); tone(at, f, 0.12 * lv, 0.16, { attack: 0.03, detune: 4 }); tone(at, f * 2.71, 0.05 * lv, 0.1, { attack: 0.03 }); },
};

function cue(id, at) {
  for (const [inst, f, start, lv] of CUES[id] ?? CUES.mei) INSTRUMENTS[inst](at + start, f, lv);
}

/** Plays one of the coach-screen sounds. Silent until the player has tapped or clicked once. */
export function play(name, coachId) {
  // Safari can still be waking the audio up on the very first tap: play once it is.
  if (ctx && ctx.state === 'suspended' && name !== 'hover' && !isMuted()) { ctx.resume().then(() => play(name, coachId), () => {}); return; }
  if (!ready()) return;
  const t = ctx.currentTime + 0.005;
  if (name === 'hover') {
    if (prefers('(prefers-reduced-motion: reduce)') || performance.now() - lastHover < 70) return;
    lastHover = performance.now();
    tone(t, R(1150, 1250), 0.4, 0.006); burst(t, 2600, 2, 0.35, 0.0006);
  } else if (name === 'pick') {
    clack(t, 0.9); clack(t + 0.055, 0.6);
    cue(coachId, t + 0.14);
  } else if (name === 'confirm') {
    setDown(t, 1);
    [N.D5, N.E5, N.A5].forEach((f, i) => INSTRUMENTS.glass(t + 0.1 + i * 0.085, f, 0.8 - i * 0.1));
  }
}

/** Turns sound on or off (shared with the table and Settings). */
export function setMuted(muted) {
  try { localStorage.setItem(MUTED_KEY, String(muted)); } catch { /* storage blocked: this visit only */ }
  if (!muted) unlock();
}

/** A small speaker button for the page header; keeps the shared sound setting. */
export function muteButton(onToggle) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'wel-sound';
  const draw = () => {
    const off = isMuted();
    b.setAttribute('aria-pressed', String(!off));
    b.setAttribute('aria-label', off ? 'Sound off' : 'Sound on');
    b.title = off ? 'Sound off' : 'Sound on';
    b.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M4 9h4l5-4v14l-5-4H4z"/>' +
      (off ? '<path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'
        : '<path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>') + '</svg>';
  };
  b.addEventListener('click', () => {
    setMuted(!isMuted());
    draw();
    onToggle?.(!isMuted());
  });
  draw();
  return b;
}

// Unlock on the first gesture. touchend and click are the events older iOS accepts.
if (typeof window !== 'undefined') {
  for (const type of ['pointerdown', 'touchend', 'click', 'keydown']) window.addEventListener(type, unlock, { capture: true, passive: true });
}
