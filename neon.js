(() => {
  const root = document.documentElement;
  const stage = document.querySelector('.neon-stage');
  const replay = document.querySelector('.neon-replay');
  if (!stage || !replay) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const circuits = [stage.querySelector('.neon-upper'), stage.querySelector('.neon-lower')];
  const spill = stage.querySelector('.neon-wall-spill');
  let animations = [];
  let turn = 0;
  let ready = false;
  const sessionKey = 'daily-mahjong-neon-v1';
  const clear = () => { animations.forEach(animation => animation.cancel()); animations = []; };
  function settle() {
    turn++;
    clear();
    root.dataset.neon = 'settled';
    try { sessionStorage.setItem(sessionKey, 'seen'); } catch {}
    replay.hidden = reduced.matches;
  }
  async function ignite() {
    if (!ready) return;
    if (reduced.matches || !Element.prototype.animate) { settle(); return; }
    clear();
    const current = ++turn;
    root.dataset.neon = 'igniting';
    const timing = { duration: 5800, fill: 'both', easing: 'linear' };
    animations = [
      stage.querySelector('.neon-off').animate([
        {opacity:.55,offset:0},{opacity:.55,offset:.3},{opacity:.18,offset:.8},{opacity:0,offset:.96},{opacity:0,offset:1}
      ],timing),
      circuits[0].animate([
        {opacity:0,offset:0},{opacity:0,offset:.06},
        {opacity:.5,offset:.1},{opacity:.18,offset:.16},
        {opacity:.82,offset:.22},{opacity:.82,offset:.29},{opacity:.32,offset:.35},
        {opacity:1,offset:.42},{opacity:1,offset:.51},{opacity:.48,offset:.57},
        {opacity:.94,offset:.64},{opacity:.94,offset:.72},{opacity:.62,offset:.78},
        {opacity:1,offset:.88},{opacity:1,offset:1}
      ], timing),
      circuits[1].animate([
        {opacity:0,offset:0},{opacity:0,offset:.12},
        {opacity:.34,offset:.19},{opacity:.1,offset:.25},
        {opacity:.74,offset:.33},{opacity:.74,offset:.39},{opacity:.26,offset:.45},
        {opacity:.93,offset:.53},{opacity:.93,offset:.61},{opacity:.38,offset:.68},
        {opacity:.86,offset:.76},{opacity:.86,offset:.82},{opacity:.57,offset:.87},
        {opacity:1,offset:.96},{opacity:1,offset:1}
      ], timing),
      spill.animate([
        {opacity:0,offset:0},{opacity:.08,offset:.1},{opacity:.03,offset:.16},
        {opacity:.2,offset:.24},{opacity:.12,offset:.35},{opacity:.35,offset:.43},
        {opacity:.22,offset:.57},{opacity:.39,offset:.64},{opacity:.24,offset:.7},
        {opacity:.42,offset:.8},{opacity:.32,offset:.87},{opacity:.5,offset:.96},{opacity:.5,offset:1}
      ], timing)
    ];
    try { await Promise.all(animations.map(animation => animation.finished)); }
    catch { return; }
    if (current === turn) settle();
  }
  replay.addEventListener('click', ignite);
  reduced.addEventListener('change', () => { if (ready && reduced.matches) settle(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && ready && root.dataset.neon === 'igniting') settle();
  });
  async function initialise() {
    try {
      await Promise.all([...stage.querySelectorAll('img')].map(image => image.decode()));
      if (!root.hasAttribute('data-neon')) return;
      ready = true;
      let seen = false;
      try { seen = sessionStorage.getItem(sessionKey) === 'seen'; } catch {}
      if (seen || reduced.matches) settle();
      else { replay.hidden = false; ignite(); }
    } catch {
      clear();
      root.removeAttribute('data-neon');
      replay.hidden = true;
    }
  }
  initialise();
})();
