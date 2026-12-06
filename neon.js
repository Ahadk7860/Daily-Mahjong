// The sign is simply lit when the page opens: no warm-up, no flicker, on every device.
// If the sign artwork fails to load, the text fallback takes its place.
(() => {
  const root = document.documentElement;
  const stage = document.querySelector('.neon-stage');
  if (!stage) return;
  root.dataset.neon = 'settled';
  const fail = () => { root.dataset.neon = 'failed'; };
  for (const img of stage.querySelectorAll('img.neon-on')) {
    if (img.complete && img.getAttribute('src') && !img.naturalWidth) fail();
    else img.addEventListener('error', fail, { once: true });
  }
})();
