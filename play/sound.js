// Table sounds for every mahjong view (/play/ 2.5D and 3D, solo and online).
//
// Nothing is downloaded: every sound is synthesised in the page the first time the player
// clicks or presses a key (browsers keep audio locked until then). Each hit is built from
// a physical recipe and rendered once into a few short buffers with small random
// differences, so no two discards sound exactly alike, and playing one costs a single
// buffer source. The recipes:
//
//   thud   a tile set down on a wooden table: a low body "thump" whose pitch drops as the
//          table swallows the blow, a few short wooden "tok" resonances, a dull contact
//          click and sometimes a tiny settle bounce. The chess-piece-on-a-board sound.
//   clack  two tiles knocking together: bright, hard, very short (melamine on melamine).
//   set    a lighter thud for tiles placed rather than thrown (draws, deals, a revealed hand).
//   slide  a tile dragged across the table: band-passed friction noise.
//   die    a small hard cube landing on wood.
//
// API (unchanged for older callers): tableSound.play(event, soft)
//   or tableSound.play(event, { soft, delay, seat, n })
//   delay  ms until the tile lands on screen, so the thud lands with it
//   seat   where it happens relative to you: 0 you, 1 right, 2 across, 3 left (stereo + distance)
//   n      tiles in a dealt block
const tableSound = (() => {
 const toggle = document.getElementById('sound');
 let ctx = null, master = null, room = null, enabled = true, voices = 0;
 const bank = {};
 try { enabled = localStorage.getItem('mahjong-muted') !== 'true'; } catch {}

 const R = (a, b) => a + Math.random() * (b - a);
 const pick = list => list[Math.floor(Math.random() * list.length)];

 // ---- Offline synthesis into Float32Arrays ----
 // RBJ biquad, run over a whole array.
 function filter(x, type, f, q, sr) {
  const w = 2 * Math.PI * Math.min(f, sr * .45) / sr, cs = Math.cos(w), al = Math.sin(w) / (2 * q);
  let b0, b1, b2;
  if (type === 'low') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; }
  else if (type === 'high') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; }
  else { b0 = al; b1 = 0; b2 = -al; }                           // band-pass, 0 dB peak
  const a0 = 1 + al, a1 = -2 * cs / a0, a2 = (1 - al) / a0;
  b0 /= a0; b1 /= a0; b2 /= a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
   const y = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
   x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
 }
 function noise(n) { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = Math.random() * 2 - 1; return a; }

 // Add one impact into `out` starting at sample `at`.
 //  modes: [freq, level, decay seconds]; body: [freq, level, decay, pitch drop]; click/thump: filtered noise bursts.
 function impact(out, at, sr, { gain = 1, body, modes = [], click, thump }) {
  const add = (sig, offset = 0) => { for (let i = 0; i < sig.length && at + offset + i < out.length; i++) out[at + offset + i] += sig[i] * gain; };
  if (body) {
   const [f, lv, tau, drop] = body, n = Math.ceil(tau * 7 * sr), s = new Float32Array(n);
   let ph = 0;
   for (let i = 0; i < n; i++) {
    const t = i / sr;
    ph += 2 * Math.PI * f * (1 + drop * Math.exp(-t / .007)) / sr;
    s[i] = Math.sin(ph) * lv * Math.exp(-t / tau) * Math.min(1, i / (sr * .0008));
   }
   add(s);
  }
  for (const [f, lv, tau] of modes) {
   const n = Math.ceil(tau * 7 * sr), s = new Float32Array(n), w = 2 * Math.PI * f / sr, p0 = Math.random() * 6.28;
   for (let i = 0; i < n; i++) s[i] = Math.sin(p0 + w * i) * lv * Math.exp(-i / (sr * tau)) * Math.min(1, i / (sr * .0004));
   add(s);
  }
  for (const [burst, type] of [[click, 'band'], [thump, 'low']]) {
   if (!burst) continue;
   const [f, q, lv, tau] = burst, n = Math.ceil(tau * 8 * sr), s = noise(n);
   for (let i = 0; i < n; i++) s[i] *= Math.exp(-i / (sr * tau));
   filter(s, type, f, q, sr);
   if (type === 'band') filter(s, 'band', f, q, sr);
   for (let i = 0; i < n; i++) s[i] *= lv * (type === 'band' ? 2.2 : 1);
   add(s);
  }
 }

 // Recipes. `k` scales pitch so one recipe gives tiles of slightly different sizes and spots on the table.
 const RECIPES = {
  thud: k => ({
   body: [R(92, 112) * k, .62, R(.03, .04), .55],
   modes: [[R(240, 280) * k, .32, R(.025, .032)], [R(380, 440) * k, .78, R(.022, .028)], [R(640, 720) * k, .6, R(.015, .019)],
    [R(1000, 1150) * k, .34, .01], [R(1650, 1900) * k, .14, .006], [R(2700, 3100) * k, .07, .004]],
   thump: [R(500, 650), .7, .8, .005],
   click: [R(2000, 2600), 1.1, .3, .0009],
  }),
  set: k => ({
   gain: .55,
   body: [R(120, 145) * k, .7, R(.02, .026), .35],
   modes: [[R(520, 600) * k, .4, .014], [R(900, 1020) * k, .25, .009], [R(2300, 2700) * k, .1, .004]],
   thump: [700, .7, .45, .003],
   click: [R(2800, 3400), 1.2, .2, .0007],
  }),
  clack: k => ({
   gain: .5,
   body: [R(240, 290) * k, .2, .012, .2],
   modes: [[R(1750, 2050) * k, .55, R(.008, .012)], [R(2900, 3300) * k, .45, .006], [R(4400, 5000) * k, .26, .004], [R(6500, 7300) * k, .12, .0025]],
   click: [R(4200, 5200), 1.2, .5, .0006],
  }),
  die: k => ({
   gain: .5,
   body: [R(170, 210) * k, .45, .016, .3],
   modes: [[R(880, 1000) * k, .4, .01], [R(1500, 1700) * k, .3, .007], [R(2600, 3000) * k, .2, .005], [R(4000, 4600) * k, .1, .003]],
   click: [R(3600, 4400), 1.4, .45, .0006],
  }),
 };

 function render(seconds, draw) {
  const sr = ctx.sampleRate, out = new Float32Array(Math.ceil(seconds * sr));
  draw(out, sr);
  const buf = ctx.createBuffer(1, out.length, sr);
  buf.copyToChannel ? buf.copyToChannel(out, 0) : buf.getChannelData(0).set(out);
  return buf;
 }
 const hitBuffer = (name, k, extra) => render(.3, (out, sr) => {
  impact(out, 0, sr, RECIPES[name](k));
  if (extra) extra(out, sr);
 });
 function slideBuffer(len) {
  return render(len + .02, (out, sr) => {
   const n = Math.ceil(len * sr), s = noise(n);
   filter(s, 'band', R(700, 1000), .6, sr); filter(s, 'high', 250, .7, sr);
   let grain = 0;
   for (let i = 0; i < n; i++) {
    const t = i / n;
    grain += (Math.random() - grain) * .004;                  // slow wobble: uneven felt and wood grain
    out[i] = s[i] * .55 * Math.sin(Math.PI * Math.min(1, t * 1.15)) ** .8 * (.55 + grain * .9);
   }
  });
 }
 // The wash at the start of a hand: tiles swirled face down, clacking and sliding, then the four walls squared up.
 function washBuffer() {
  return render(1.45, (out, sr) => {
   const bed = noise(Math.ceil(1.05 * sr));
   filter(bed, 'band', 650, .5, sr); filter(bed, 'high', 180, .7, sr);
   let g = 0;
   for (let i = 0; i < bed.length; i++) {
    const t = i / bed.length;
    g += (Math.random() - g) * .002;
    out[i] += bed[i] * .32 * Math.sin(Math.PI * t) ** .6 * (.5 + g);
   }
   let t = .02;
   while (t < 1) {                                          // dense, uneven clatter, thickest mid-swirl
    const busy = Math.sin(Math.PI * t);
    impact(out, Math.floor(t * sr), sr, { ...RECIPES[Math.random() < .8 ? 'clack' : 'set'](R(.8, 1.2)), gain: R(.08, .3) * (.4 + busy) });
    t += R(.006, .045) / (.35 + busy);
   }
   for (let w = 0; w < 4; w++) {                            // each wall pushed straight: a short slide and a knock
    const at = .9 + w * .11 + R(0, .03);
    const sl = noise(Math.ceil(.12 * sr));
    filter(sl, 'band', 520, .7, sr);
    for (let i = 0; i < sl.length; i++) out[Math.floor(at * sr) + i] += sl[i] * .28 * Math.sin(Math.PI * i / sl.length);
    impact(out, Math.floor((at + .11) * sr), sr, { ...RECIPES.set(R(.85, 1)), gain: .45 });
   }
  });
 }
 // A hand laid down at the end: the tiles topple flat one after another.
 function toppleBuffer() {
  return render(.75, (out, sr) => {
   let t = 0;
   for (let i = 0; i < 14; i++) {
    impact(out, Math.floor(t * sr), sr, { ...RECIPES[i % 3 ? 'set' : 'clack'](R(.92, 1.12)), gain: R(.35, .55) * (1 - i * .025) });
    t += R(.018, .03);
   }
  });
 }

 // Each set of buffers is made the first time it is needed, and the rest are warmed up in
 // small slices after the first click so the page never stalls.
 const MAKERS = {
  thud: () => [1, .94, 1.06, .97, 1.03, .9].map(k => hitBuffer('thud', k, Math.random() < .55 ? (out, sr) =>
   impact(out, Math.floor(R(.014, .024) * sr), sr, { ...RECIPES.set(k * 1.05), gain: R(.1, .17) }) : null)),
  set: () => [1, .95, 1.05, .9, 1.1].map(k => hitBuffer('set', k)),
  clack: () => [1, .93, 1.07, .97, 1.04, .9].map(k => hitBuffer('clack', k)),
  wash: () => [washBuffer()],
  die: () => [1, .92, 1.08, .97].map(k => hitBuffer('die', k)),
  slide: () => [.09, .13, .2].map(slideBuffer),
  topple: () => [toppleBuffer(), toppleBuffer()],
 };
 const get = name => bank[name] || (MAKERS[name] ? (bank[name] = MAKERS[name]()) : null);
 function build() {
  const names = Object.keys(MAKERS);
  const step = () => { const name = names.shift(); if (!name) return; get(name); setTimeout(step, 30); };
  setTimeout(step, 0);
 }

 function makeRoom() {
  // A short, dark room: a little air around each knock so it does not sound pasted on.
  const sr = ctx.sampleRate, n = Math.ceil(.42 * sr), ir = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
   const d = noise(n);
   filter(d, 'low', 3200, .7, sr);
   for (let i = 0; i < n; i++) d[i] *= Math.exp(-i / (sr * .075)) * (i < sr * .006 ? 0 : 1);
   ir.getChannelData(c).set(d);
  }
  const conv = ctx.createConvolver(); conv.buffer = ir;
  const wet = ctx.createGain(); wet.gain.value = .16;
  conv.connect(wet).connect(master);
  return conv;
 }

 function unlock() {
  if (!enabled) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  if (!ctx) {
   try { ctx = new AC({ latencyHint: 'interactive' }); } catch { ctx = new AC(); }
   const comp = ctx.createDynamicsCompressor();
   comp.threshold.value = -8; comp.knee.value = 6; comp.ratio.value = 3; comp.attack.value = .002; comp.release.value = .12;
   master = ctx.createGain(); master.gain.value = .75;
   master.connect(comp).connect(ctx.destination);
   try { room = makeRoom(); } catch { room = null; }
   build();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
 }

 // Play one buffer at time `at` (seconds, audio clock), placed at a seat.
 function voice(name, at, gain = 1, seat = 0, rate = 1) {
  if (voices > 28) return;
  const list = get(name);
  if (!list) return;
  const src = ctx.createBufferSource();
  src.buffer = pick(list);
  src.playbackRate.value = rate * R(.985, 1.015);
  let node = src;
  const g = ctx.createGain(); g.gain.value = gain * (seat === 2 ? .6 : seat ? .78 : 1);
  node = node.connect(g);
  if (seat === 2) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600; node = node.connect(lp); }
  if (seat && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = seat === 1 ? .55 : seat === 3 ? -.55 : 0; node = node.connect(p); }
  node.connect(master);
  if (room) node.connect(room);
  voices++;
  src.onended = () => { voices--; };
  src.start(Math.max(at, ctx.currentTime));
 }

 function play(event, opts) {
  if (!enabled || !ctx || ctx.state !== 'running' || document.hidden) return;
  const o = typeof opts === 'object' && opts ? opts : { soft: !!opts };
  const seat = o.seat || 0, soft = !!o.soft;
  const t = ctx.currentTime + .006, land = t + Math.max(0, o.delay || 0) / 1000;
  switch (event) {
   case 'select':                                           // nudging a tile up in your hand
    voice('clack', t, .32, 0, 1.15); break;
   case 'lift':                                             // backwards-compatible name for your draw
   case 'draw':                                             // a tile slid off the wall, then set in the hand
    voice('slide', t, seat ? .35 : .55, seat, 1.2);
    voice('set', Math.max(land, t + .07), seat ? .55 : .85, seat); break;
   case 'land':
   case 'flower':
    voice('set', land, soft ? .5 : .8, seat); break;
   case 'deal': {                                           // a block of tiles taken from the wall and set down
    const n = o.n || 1;
    voice('clack', t, .4, seat, R(.95, 1.05));
    for (let i = 0; i < n; i++) voice('set', land + i * .024, .5 - i * .05, seat);
    break;
   }
   case 'discard':                                          // the thud
    voice('thud', land, soft ? .82 : 1.05, seat);
    break;
   case 'claim':                                            // pick up the matching tiles, knock them, lay the meld
    voice('clack', t, .55, seat);
    voice('clack', t + R(.06, .08), .45, seat, .96);
    voice('thud', Math.max(land, t + .17), .9, seat);
    voice('set', Math.max(land, t + .17) + .035, .35, seat);
    break;
   case 'kong':                                             // four tiles slapped down
    for (let i = 0; i < 3; i++) voice('clack', t + i * .055, .5 - i * .06, seat, 1 + i * .03);
    voice('thud', Math.max(land, t + .2), 1, seat);
    voice('thud', Math.max(land, t + .2) + .045, .55, seat, 1.06);
    break;
   case 'win':                                              // slap the winning tile, push the hand down
    voice('thud', t, 1.2, seat, .94);
    voice('topple', t + .16, .9, seat);
    break;
   case 'reveal':                                           // a drawn hand: everyone lays their tiles down
    voice('topple', t, .55, 1); voice('topple', t + .09, .5, 3); voice('topple', t + .05, .5, 2); voice('topple', t + .13, .6, 0);
    break;
   case 'wash':                                             // shuffling and building the walls
   case 'shuffle':
    voice('wash', t, .9); break;
   case 'dice': {                                           // three dice tumble and bounce to rest
    for (let i = 0; i < 3; i++) {
     const d = (o.dur || 950) / 1000 + i * .09;
     [.33, .66, .9, .97].forEach((k, b) => voice('die', t + d * k + R(-.012, .012), [.7, .45, .25, .12][b], 0, R(.9, 1.15)));
    }
    break;
   }
   case 'push':                                             // the walls pushed in to the middle
    for (let i = 0; i < 4; i++) voice('slide', t + i * .06, .4, i, .85);
    break;
  }
 }

 function update() {
  if (!toggle) return;
  // The table's Settings sheet shows sound as a switch; older pages had a text button.
  if (toggle.getAttribute('role') === 'switch') toggle.setAttribute('aria-checked', String(enabled));
  else { toggle.textContent = enabled ? 'Sound on' : 'Sound off'; toggle.setAttribute('aria-pressed', String(enabled)); }
  if (master) master.gain.setValueAtTime(enabled ? .75 : 0, ctx.currentTime);
 }
 if (toggle) toggle.onclick = () => {
  enabled = !enabled;
  try { localStorage.setItem('mahjong-muted', String(!enabled)); } catch {}
  if (enabled) unlock();
  update();
  if (enabled) setTimeout(() => play('discard'), 60);
 };
 window.addEventListener('pointerdown', unlock, true);
 window.addEventListener('keydown', unlock, true);
 update();
 return { play, unlock, get ready() { return !!bank.thud; } };
})();
