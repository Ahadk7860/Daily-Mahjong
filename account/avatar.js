// One square picture for a player, the same shape everywhere: rail, Home, profile, friends,
// mailbox and game history. Size and corners come from CSS (.avatar in site-nav.css).
import { avatarArt } from '/account/form-model.js';

export function avatarImg(id, { size = 96, lazy = false, className = '' } = {}) {
  const art = avatarArt(id);
  const img = document.createElement('img');
  img.src = art.src;
  img.alt = '';
  img.width = size;
  img.height = size;
  img.decoding = 'async';
  if (lazy) img.loading = 'lazy';
  img.className = ['avatar', art.tile ? 'avatar-tile' : '', className].filter(Boolean).join(' ');
  return img;
}

/** Points an existing <img> at a new picture, keeping its size. */
export function setAvatar(img, id) {
  const art = avatarArt(id);
  img.src = art.src;
  img.classList.add('avatar');
  img.classList.toggle('avatar-tile', art.tile);
}
