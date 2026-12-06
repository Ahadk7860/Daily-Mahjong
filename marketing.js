(() => {
  const brand = window.MAHJONG_BRAND;
  if (brand) {
    document.querySelectorAll('[data-brand-name]').forEach(el => { el.textContent = brand.name; });
    document.title = document.title.replace('Daily Mahjong', brand.name);
    document.querySelectorAll('.navbar-brand').forEach(el => { el.setAttribute('aria-label', `${brand.name} home`); });
    document.querySelector('.house-scene')?.style.setProperty('--house-image', `url("${brand.assets.house}")`);
    document.querySelectorAll('[data-asset]').forEach(img => { const assetKey = brand.exactGeometryOff && img.dataset.asset.endsWith('Off') ? img.dataset.asset.replace('Off','On') : img.dataset.asset; const source = brand.assets[assetKey]; img.src = '/' + source; if (img.dataset.asset.startsWith('navbar')) return; img.srcset = `${source.replace('.webp', '-1920.webp')} 1920w, ${source} 3840w`; img.sizes = img.dataset.asset.startsWith('wordmark') ? '(max-width:760px) 56vw, 42vw' : '(max-width:760px) 90vw, 68vw'; });
  }
  document.querySelectorAll('[data-year]').forEach(el => { el.textContent = new Date().getFullYear(); });
  // Log in / Sign up: account-ui.js opens #account-dialog.
  const room = document.querySelector('#room-dialog');
  document.querySelectorAll('[data-room-preview]').forEach(button => button.addEventListener('click', () => room.showModal()));
  document.querySelectorAll('dialog').forEach(dialog => {
    dialog.querySelectorAll('.dialog-close,.dialog-dismiss').forEach(button => button.addEventListener('click', () => dialog.close()));
    dialog.addEventListener('click', event => { if (event.target === dialog) { const r = dialog.getBoundingClientRect(); if(event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close(); } });
  });
})();
// Home page "Tonight" countdown to the next 7:00 PM in Los Angeles, whatever the visitor's time zone.
(() => {
  const long = document.querySelectorAll('[data-countdown]'), short = document.querySelectorAll('[data-countdown-short]');
  if (!long.length && !short.length) return;
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const pad = n => String(n).padStart(2, '0');
  function tick() {
    const p = Object.fromEntries(fmt.formatToParts(new Date()).map(x => [x.type, +x.value]));
    let s = 19 * 3600 - (p.hour * 3600 + p.minute * 60 + p.second);
    if (s <= 0) s += 24 * 3600;
    const live = s > 23 * 3600; // the first hour after 7 PM
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
    long.forEach(el => { el.textContent = live ? 'The tournament is on now' : `Doors open in ${h ? `${h}h ` : ''}${m}m`; });
    short.forEach(el => { el.textContent = live ? 'LIVE' : `${pad(h)}:${pad(m)}:${pad(s % 60)}`; });
  }
  tick();
  setInterval(tick, 1000);
})();
