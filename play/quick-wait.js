// Shared by the Hong Kong and American tables (play/main.js, american/play/main.js).
//
// Quick match: "Finding players" over the table while the queue looks for a seat. A Cloud Mahjong tile
// keeps turning over (face, back, face: one full turn, so the loop has no seam), with how full the table
// is (X/4), the four seats filling one by one with each player's name and rating as they sit down, and
// a way out. No clock.
export const quickWait = {
  box: null, since: Date.now(), count: 1, names: [],
  show(msg) {
    if (msg.since) this.since = Math.min(this.since, msg.since);
    if (!this.box) {
      const flip = document.createElement('div');
      flip.className = 'quick-flip'; flip.setAttribute('aria-hidden', 'true');
      const tile = document.createElement('div'); tile.className = 'quick-tile';
      const [face, back] = ['quick-face', 'quick-back'].map((cls) => {
        const img = document.createElement('img');
        img.className = cls; img.alt = ''; img.width = 160; img.height = 160;
        img.src = '/assets/branding/c2/logo-160.d35c7ce938.png';
        return img;
      });
      tile.append(face, back); flip.append(tile);
      const title = document.createElement('h2'); title.textContent = 'Finding players';
      const seats = document.createElement('b'); seats.className = 'quick-count';
      const list = document.createElement('ol'); list.className = 'quick-seats';
      for (let i = 0; i < 4; i++) {
        const li = document.createElement('li');
        const name = document.createElement('span'); const rating = document.createElement('small');
        li.append(name, rating);
        list.append(li);
      }
      const note = document.createElement('p');
      const cancel = document.createElement('a');
      cancel.href = '/lobby/'; cancel.className = 'quick-cancel'; cancel.textContent = 'Cancel';
      this.box = document.createElement('div');
      this.box.className = 'quick-wait'; this.box.setAttribute('role', 'status');
      this.box.append(flip, title, seats, list, note, cancel);
      document.body.append(this.box);
      this.seats = seats; this.note = note; this.list = list;
    }
    if (msg.count) this.count = Math.max(1, Math.min(4, msg.count));
    if (Array.isArray(msg.players)) this.names = msg.players.slice(0, 3);
    this.seats.textContent = `${this.count}/4`;
    // Seat 1 is always you; the others fill in as players sit down. A newly arrived player fades in.
    [...this.list.children].forEach((li, i) => {
      const p = i === 0 ? { name: 'You' } : this.names[i - 1];
      const filled = i === 0 || (i < this.count && !!p) || this.count >= 4;
      const name = i === 0 ? 'You' : p?.name ?? (filled ? 'Player' : 'Searching…');
      if (li.dataset.name !== name) {
        li.dataset.name = name;
        li.className = filled ? 'in' : 'empty';
        if (filled && i > 0) { li.classList.add('arrive'); }
        li.firstChild.textContent = name;
        li.lastChild.textContent = filled && p?.rating ? p.rating : '';
      }
    });
    const newest = this.names[Math.min(this.count - 1, this.names.length) - 1];
    this.note.textContent = this.count >= 4 ? 'Your table is ready.'
      : newest && this.count > 1 ? `${newest.name} joined. Looking for ${4 - this.count} more…`
      : 'Looking for players near your rating…';
    this.box.hidden = false;
  },
  hide() { this.box?.remove(); this.box = null; },
};
