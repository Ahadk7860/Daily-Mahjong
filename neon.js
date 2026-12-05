(() => {
  const root = document.documentElement;
  const stage = document.querySelector('.neon-stage');
  const replay = document.querySelector('.neon-replay');
  if (!stage || !replay) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const circuits = [...stage.querySelectorAll('.neon-circuit')];
  const off = [...stage.querySelectorAll('.neon-off')];
  const spill = stage.querySelector('.neon-wall-spill');
  const key = `neon-${window.MAHJONG_BRAND?.artworkVersion || 'house-v1'}`;
  let animations = [], ready = false, turn = 0;
  function clear() { animations.forEach(a => a.cancel()); animations = []; }
  function settle() {
    turn++; clear(); root.dataset.neon = 'settled';
    try { sessionStorage.setItem(key, 'seen'); } catch {}
    replay.hidden = reduced.matches;
  }
  async function ignite() {
    if (!ready) return;
    if (reduced.matches || !Element.prototype.animate) { settle(); return; }
    clear(); const current = ++turn; root.dataset.neon = 'igniting';
    const timing = { duration: 5800, fill: 'both', easing: 'linear' };
    // Two asynchronous transformers: irregular dips, no rapid full-screen strobe.
    const offsets = [0,.08,.14,.21,.29,.38,.47,.57,.67,.77,.87,.96,1];
    const powers = [[0,0,.28,.12,.68,.36,.89,.55,.94,.7,1,1,1], [0,0,0,.18,.06,.6,.29,.88,.46,.93,.67,1,1]];
    animations = circuits.map((image,i) => image.animate(offsets.map((offset,j) => ({offset,opacity:powers[i % powers.length][j]})),timing));
    animations.push(...off.map(image => image.animate([{opacity:1,offset:0},{opacity:.85,offset:.4},{opacity:.3,offset:.8},{opacity:0,offset:1}],timing)));
    if(spill) animations.push(spill.animate([{opacity:0},{opacity:.1},{opacity:.04},{opacity:.22},{opacity:.12},{opacity:.4},{opacity:.28},{opacity:.6}],timing));
    try { await Promise.all(animations.map(a => a.finished)); } catch { return; }
    if(current === turn) settle();
  }
  replay.addEventListener('click', ignite);
  reduced.addEventListener('change', () => { if(ready && reduced.matches) settle(); });
  document.addEventListener('visibilitychange', () => { if(document.hidden && ready && root.dataset.neon === 'igniting') settle(); });
  async function initialise() {
    try {
      await Promise.all([...stage.querySelectorAll('img')].map(img => img.decode()));
      ready = true;
      let seen = false; try { seen = sessionStorage.getItem(key) === 'seen'; } catch {}
      if(seen || reduced.matches || !root.hasAttribute('data-neon')) settle();
      else { replay.hidden = false; ignite(); }
    } catch { clear(); root.dataset.neon = 'failed'; replay.hidden = true; }
  }
  initialise();
})();
