// Learn (/learn/): the Hong Kong / American switch (shared with the Play page through cm:game) and
// how much of the picture guide this device has read (the table page keeps cm:guide-done).
(() => {
  const PARTS = ['basics', 'tiles', 'scoring', 'buttons', 'words'];
  const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };

  function show(game, save) {
    const am = game === 'american';
    for (const r of document.querySelectorAll('.game-seg input[name=game]')) r.checked = r.value === (am ? 'american' : 'hong-kong');
    for (const n of document.querySelectorAll('[data-hk][data-am]')) n.textContent = am ? n.dataset.am : n.dataset.hk;
    for (const a of document.querySelectorAll('a[data-hk-href][data-am-href]')) a.href = am ? a.dataset.amHref : a.dataset.hkHref;
    for (const s of document.querySelectorAll('[data-for]')) s.hidden = s.dataset.for !== (am ? 'american' : 'hong-kong');
    const bar = document.querySelector('[data-progress]');
    if (bar) bar.hidden = am || !done.length;
    if (save) { try { localStorage.setItem('cm:game', am ? 'american' : 'hong-kong'); } catch { /* private mode */ } }
  }

  let done = [];
  try { done = (JSON.parse(read('cm:guide-done') ?? '[]') || []).filter((p) => PARTS.includes(p)); } catch { done = []; }
  for (const a of document.querySelectorAll('[data-part]')) a.classList.toggle('is-done', done.includes(a.dataset.part));
  const bar = document.querySelector('[data-progress]');
  if (bar && done.length) {
    bar.querySelector('b').style.width = `${Math.round(100 * done.length / PARTS.length)}%`;
    bar.querySelector('span').textContent = `${done.length} of ${PARTS.length} parts read`;
    const next = PARTS.find((p) => !done.includes(p));
    const start = document.querySelector('[data-start]');
    if (start) {
      start.textContent = next ? 'Keep going' : 'Read it again';
      start.dataset.hkHref = `/play/?guide=${next ?? 'basics'}`;
    }
  }

  const asked = new URLSearchParams(location.search).get('game');
  show(asked === 'american' || (!asked && read('cm:game') === 'american') ? 'american' : 'hong-kong', false);
  for (const r of document.querySelectorAll('.game-seg input[name=game]')) r.addEventListener('change', () => { if (r.checked) show(r.value, true); });
})();
