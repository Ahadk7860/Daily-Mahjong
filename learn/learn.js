// Learn (/learn/): the Hong Kong / American switch (shared with the Play page through cm:game) and
// how much of each picture guide this device has read (the table pages keep cm:guide-done and
// cm:am-guide-done).
(() => {
  const GUIDES = {
    'hong-kong': { parts: ['basics', 'tiles', 'scoring', 'buttons', 'words'], key: 'cm:guide-done', attr: 'part', href: (p) => `/play/?guide=${p}`, start: 'hkHref' },
    american: { parts: ['basics', 'card', 'charleston', 'jokers', 'paying', 'words'], key: 'cm:am-guide-done', attr: 'amPart', href: (p) => `/american/play/?guide=${p}`, start: 'amHref' },
  };
  const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const start = document.querySelector('[data-start]');
  const bar = document.querySelector('[data-progress]');
  const done = {};
  for (const [game, g] of Object.entries(GUIDES)) {
    try { done[game] = (JSON.parse(read(g.key) ?? '[]') || []).filter((p) => g.parts.includes(p)); } catch { done[game] = []; }
    for (const a of document.querySelectorAll('a')) if (a.dataset[g.attr]) a.classList.toggle('is-done', done[game].includes(a.dataset[g.attr]));
    // The start button goes to the first part not read yet.
    const next = g.parts.find((p) => !done[game].includes(p));
    if (start && done[game].length) start.dataset[g.start] = g.href(next ?? 'basics');
  }

  function show(game, save) {
    const am = game === 'american';
    const id = am ? 'american' : 'hong-kong';
    for (const r of document.querySelectorAll('.game-seg input[name=game]')) r.checked = r.value === id;
    for (const n of document.querySelectorAll('[data-hk][data-am]')) n.textContent = am ? n.dataset.am : n.dataset.hk;
    for (const a of document.querySelectorAll('a[data-hk-href][data-am-href]')) a.href = am ? a.dataset.amHref : a.dataset.hkHref;
    for (const s of document.querySelectorAll('[data-for]')) s.hidden = s.dataset.for !== id;
    const read = done[id], parts = GUIDES[id].parts;
    if (start) start.textContent = !read.length ? 'Start the guide' : read.length < parts.length ? 'Keep going' : 'Read it again';
    if (bar) {
      bar.hidden = !read.length;
      bar.querySelector('b').style.width = `${Math.round(100 * read.length / parts.length)}%`;
      bar.querySelector('span').textContent = `${read.length} of ${parts.length} parts read`;
    }
    if (save) { try { localStorage.setItem('cm:game', id); } catch { /* private mode */ } }
  }

  const asked = new URLSearchParams(location.search).get('game');
  show(asked === 'american' || (!asked && read('cm:game') === 'american') ? 'american' : 'hong-kong', false);
  for (const r of document.querySelectorAll('.game-seg input[name=game]')) r.addEventListener('change', () => { if (r.checked) show(r.value, true); });
})();
