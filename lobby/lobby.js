// The Play page: fills in tonight's line in the visitor's own time.
import { eventLine } from '/site-nav-model.js';

const line = document.querySelector('[data-lobby-tonight]');
if (line) {
  try {
    const now = eventLine(new Date());
    line.textContent = now.live ? `Nightly 7 is live now. ${now.detail}.` : `${now.text}. ${now.detail}.`;
  } catch { /* no time zones: keep the plain text */ }
}
