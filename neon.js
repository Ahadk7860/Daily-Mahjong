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
    const timing = { duration: 8000, fill: 'both', easing: 'linear' };
    // One shared slow warm-up: all tubes brighten together, with one shallow dip.
    const light = [
      { offset: 0, opacity: 0 },
      { offset: .08, opacity: 0 },
      { offset: .26, opacity: .16 },
      { offset: .46, opacity: .55 },
      { offset: .60, opacity: .42 },
      { offset: .80, opacity: .80 },
      { offset: 1, opacity: 1 }
    ].map(frame => ({ ...frame, easing: 'ease-in-out' }));
    animations = circuits.map(image => image.animate(light, timing));
    animations.push(...off.map(image => image.animate([
      { opacity: 1, offset: 0 }, { opacity: .8, offset: .46 },
      { opacity: .4, offset: .8 }, { opacity: 0, offset: 1 }
    ], timing)));
    if (spill) animations.push(spill.animate(light.map(frame => ({ ...frame, opacity: frame.opacity * .6 })), timing));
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
