// The square crop for a player's own photo: drag to move, slide or scroll to zoom, then the
// square is saved at 256 x 256. Everything happens in the browser; only the small square is sent.
import { el } from '/account/dom.js';

const OUT = 256;           // saved size, px
const MAX_FILE = 15e6;     // bigger files are refused before decoding

/** Opens the crop dialog for an image file. Resolves with a square Blob, or null if cancelled. */
export async function cropToSquare(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error('Pick a photo (JPEG, PNG, WebP or HEIC).');
  if (file.size > MAX_FILE) throw new Error('That photo is over 15 MB. Pick a smaller one.');
  let bitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('That photo could not be opened. Try a JPEG or PNG.'); }

  const view = el('canvas', { class: 'crop-canvas', width: '640', height: '640', 'aria-label': 'Drag to move the photo inside the square' });
  const zoom = el('input', { type: 'range', min: '1', max: '4', step: '0.01', value: '1', 'aria-label': 'Zoom' });
  const cancel = el('button', { class: 'button button-quiet', type: 'button' }, 'Cancel');
  const save = el('button', { class: 'button button-jade', type: 'button' }, 'Use this photo');
  const dialog = el('dialog', { class: 'site-dialog crop-dialog', 'aria-labelledby': 'crop-title' },
    el('h2', { id: 'crop-title' }, 'Crop your photo'),
    el('p', { class: 'crop-note' }, 'Drag to move. Zoom to fit your face in the square.'),
    el('div', { class: 'crop-frame' }, view),
    el('label', { class: 'crop-zoom' }, el('span', { 'aria-hidden': 'true' }, '−'), zoom, el('span', { 'aria-hidden': 'true' }, '+')),
    el('div', { class: 'crop-actions' }, cancel, save));
  document.body.append(dialog);

  // The photo's scale so its short side fills the square, then the player's zoom on top.
  const S = view.width;
  const base = S / Math.min(bitmap.width, bitmap.height);
  let k = 1, cx = bitmap.width / 2, cy = bitmap.height / 2;   // zoom, and the photo point at the centre
  const clamp = () => {
    const half = S / (2 * base * k);
    cx = Math.min(Math.max(cx, half), bitmap.width - half);
    cy = Math.min(Math.max(cy, half), bitmap.height - half);
  };
  const draw = (ctx, size) => {
    const s = (size / S) * base * k;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(bitmap, size / 2 - cx * s, size / 2 - cy * s, bitmap.width * s, bitmap.height * s);
  };
  const paint = () => {
    clamp();
    const ctx = view.getContext('2d');
    draw(ctx, S);
    ctx.strokeStyle = '#ffffff40'; ctx.lineWidth = 2;          // thirds, as in a camera
    for (const f of [1 / 3, 2 / 3]) {
      ctx.beginPath(); ctx.moveTo(S * f, 0); ctx.lineTo(S * f, S); ctx.moveTo(0, S * f); ctx.lineTo(S, S * f); ctx.stroke();
    }
  };
  paint();

  let drag = null;
  view.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; view.setPointerCapture(e.pointerId); });
  view.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const perPx = S / view.getBoundingClientRect().width / (base * k);
    cx -= (e.clientX - drag.x) * perPx; cy -= (e.clientY - drag.y) * perPx;
    drag = { x: e.clientX, y: e.clientY };
    paint();
  });
  const end = () => { drag = null; };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
  view.addEventListener('wheel', (e) => {
    e.preventDefault();
    k = Math.min(4, Math.max(1, k * (e.deltaY < 0 ? 1.08 : 1 / 1.08)));
    zoom.value = String(k); paint();
  }, { passive: false });
  zoom.addEventListener('input', () => { k = Number(zoom.value); paint(); });
  // Arrow keys move the photo, for players without a pointer.
  view.tabIndex = 0;
  view.addEventListener('keydown', (e) => {
    const step = 20 / (base * k);
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!move) return;
    e.preventDefault(); cx += move[0]; cy += move[1]; paint();
  });

  return new Promise((resolve) => {
    const close = (value) => { dialog.close(); dialog.remove(); bitmap.close?.(); resolve(value); };
    cancel.addEventListener('click', () => close(null));
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    save.addEventListener('click', () => {
      const out = document.createElement('canvas');
      out.width = OUT; out.height = OUT;
      draw(out.getContext('2d'), OUT);
      save.disabled = true;
      // WebP where the browser can write it (Chrome, Firefox, Edge); PNG elsewhere (Safari).
      out.toBlob((blob) => close(blob), 'image/webp', 0.86);
    });
    dialog.showModal();
  });
}
