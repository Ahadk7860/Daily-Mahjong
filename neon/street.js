// Neon street landing page (/neon/): year, dialog close buttons, and the 7 PM Pacific countdown.
(() => {
  document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = new Date().getFullYear(); });
  document.querySelectorAll('dialog').forEach((d) => {
    d.querySelectorAll('.dialog-close,.dialog-dismiss').forEach((b) => b.addEventListener('click', () => d.close()));
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  });

  // Milliseconds until the next 7:00 PM in Los Angeles, whatever the visitor's own time zone.
  const TZ = 'America/Los_Angeles';
  const parts = (date) => Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(date).map((p) => [p.type, +p.value || p.value]));
  function untilSeven(now = new Date()) {
    const p = parts(now);
    const secondsToday = p.hour * 3600 + p.minute * 60 + p.second;
    let left = 19 * 3600 - secondsToday;
    if (left <= 0) left += 24 * 3600;
    return left;
  }
  const long = document.querySelectorAll('[data-countdown]');
  const short = document.querySelectorAll('[data-countdown-short]');
  const pad = (n) => String(n).padStart(2, '0');
  function tick() {
    const s = untilSeven();
    const live = s > 23 * 3600; // within the first hour after 7 PM
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const clock = `${pad(h)}:${pad(m)}:${pad(sec)}`;
    long.forEach((el) => { el.textContent = live ? 'The tournament is on now' : `Doors open in ${h ? `${h}h ` : ''}${m}m`; });
    short.forEach((el) => { el.textContent = live ? 'LIVE' : clock; });
  }
  tick();
  setInterval(tick, 1000);
})();
// Header gains a glass background once the street scrolls away.
(() => {
  const header = document.querySelector('.site-header');
  const onScroll = () => header.classList.toggle('scrolled', scrollY > 40);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();
})();
