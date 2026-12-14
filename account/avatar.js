// One square picture for a player, the same shape everywhere: rail, Home, profile, friends,
// mailbox and game history. Size and corners come from CSS (.avatar in site-nav.css).
// A player's own photo is stored at avatars/<user id>/<photo-xxxxxxxx>.webp in Supabase Storage.
import { avatarArt } from '/account/form-model.js';
import { resolveConfig } from '/lib/account/config.js';

export const PHOTO_RE = /^photo-[0-9a-f]{8}$/;

/** { src, tile } for a picture id; a photo needs its owner's id to find the file. */
export function pictureOf(id, user) {
  if (/^\/assets\/house\/[a-z0-9.-]+\.webp$/.test(id ?? '')) return { src: id, tile: false };
  if (PHOTO_RE.test(id ?? '') && user) {
    return { src: `${resolveConfig().supabaseUrl}/storage/v1/object/public/avatars/${user}/${id}.webp`, tile: false };
  }
  return avatarArt(id);
}

export function avatarImg(id, { size = 96, lazy = false, className = '', user = null } = {}) {
  const art = pictureOf(id, user);
  const img = document.createElement('img');
  img.src = art.src;
  img.alt = '';
  img.width = size;
  img.height = size;
  img.decoding = 'async';
  if (lazy) img.loading = 'lazy';
  img.className = ['avatar', art.tile ? 'avatar-tile' : '', className].filter(Boolean).join(' ');
  // A missing photo (deleted, or the network) falls back to the default cloud.
  img.addEventListener('error', () => { const d = avatarArt(null); if (img.src !== new URL(d.src, location.href).href) img.src = d.src; }, { once: true });
  return img;
}

/** Points an existing <img> at a new picture, keeping its size. */
export function setAvatar(img, id, user = null) {
  const art = pictureOf(id, user);
  img.src = art.src;
  img.classList.add('avatar');
  img.classList.toggle('avatar-tile', art.tile);
}
