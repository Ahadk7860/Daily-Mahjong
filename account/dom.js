// Small helpers shared by the Account and Settings pages.

export const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
};

/** True when this browser holds a saved full or guest session worth loading sign-in for. */
export function hasSavedSession() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      if (/^sb-.+-auth-token/.test(localStorage.key(i) ?? '')) return true;
    }
  } catch { /* storage blocked: nothing saved */ }
  return false;
}

let fieldCount = 0;
/**
 * A labelled input with a hint and a place for its error. Returns { node, input, setError }.
 * `control` is the input, select or wrapper that holds the input.
 */
export function field({ label, hint, input, wrap }) {
  const id = input.id || `f${++fieldCount}`;
  input.id = id;
  const error = el('span', { class: 'field-error', id: `${id}-error`, role: 'alert' });
  const hintNode = hint ? el('span', { class: 'field-hint', id: `${id}-hint` }, hint) : null;
  input.setAttribute('aria-describedby', [hintNode && `${id}-hint`, `${id}-error`].filter(Boolean).join(' '));
  const node = el('div', { class: 'field' },
    el('label', { class: 'field-label', for: id }, label), wrap ?? input, hintNode, error);
  const setError = (text) => {
    error.textContent = text ?? '';
    if (text) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  };
  return { node, input, setError };
}

/** Sets a status line: kind is 'ok', 'error' or 'info'; no text clears it. */
export function setStatus(node, kind, text) {
  node.textContent = text ?? '';
  if (text) node.dataset.kind = kind; else delete node.dataset.kind;
}

// Asks before leaving the page while any registered check reports unsaved changes.
const dirtyChecks = new Set();
export function guardUnsaved(isDirty) {
  dirtyChecks.add(isDirty);
  return () => dirtyChecks.delete(isDirty);
}
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (event) => {
    for (const check of dirtyChecks) {
      let dirty = false;
      try { dirty = check(); } catch { /* a check that fails does not block leaving */ }
      if (dirty) { event.preventDefault(); event.returnValue = ''; return; }
    }
  });
}
