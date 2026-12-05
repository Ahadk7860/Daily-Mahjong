// Small building blocks for the console. Everything a person typed or the
// database returned reaches the page as text, never as HTML.

export function h(name, props = {}, ...children) {
  const el = document.createElement(name);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el[k] = v;
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

export const clear = el => { el.replaceChildren(); };

export function usd(cents) {
  const n = Number(cents) || 0;
  return (n < 0 ? '-$' : '$') + (Math.abs(n) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function when(iso, seconds = false) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}

export const tag = (text, kind = '') => h('span', { class: 'tag ' + kind }, text);

// headers: 'Label' or ['Label', 'num']. cells: text, a node, or [value, 'num'].
export function table(headers, rows) {
  const cell = (name, c) => Array.isArray(c) ? h(name, { class: c[1] }, c[0]) : h(name, {}, c);
  return h('table', {}, h('thead', {}, h('tr', {}, ...headers.map(c => cell('th', c)))), h('tbody', {}, ...rows.map(r => h('tr', {}, ...r.map(c => cell('td', c))))));
}

let toastTimer;
export function toast(text, bad = false) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, bad ? 6000 : 2600);
}

// Runs a change with the button disabled; a failure is shown, never swallowed.
export async function busy(button, fn) {
  if (button) button.disabled = true;
  try { await fn(); } catch (err) { toast(String(err?.message || err), true); } finally { if (button?.isConnected) button.disabled = false; }
}

// A small form in a dialog. Resolves to the values by field name, or null if closed.
export function ask(title, fields, okLabel = 'Save', note = null) {
  return new Promise(resolve => {
    const inputs = fields.map(f => {
      const input = f.type === 'select'
        ? h('select', { name: f.name }, ...f.options.map(([value, label]) => h('option', { value }, label)))
        : h('input', { name: f.name, type: f.type ?? 'text', value: f.value ?? '', required: f.required, min: f.min, max: f.max, step: f.step, maxlength: f.type ? null : 300 });
      return h('label', {}, f.label, input);
    });
    const dlg = h('dialog', {}, h('h2', {}, title), note ? h('p', { class: 'hint' }, note) : null,
      h('form', { method: 'dialog', onsubmit: e => {
        e.preventDefault();
        const out = {};
        for (const f of fields) out[f.name] = dlg.querySelector('[name="' + f.name + '"]').value;
        dlg.close(); resolve(out);
      } }, ...inputs, h('div', { class: 'row' }, h('button', { class: 'primary' }, okLabel), h('button', { type: 'button', onclick: () => dlg.close() }, 'Cancel'))));
    dlg.addEventListener('close', () => { dlg.remove(); resolve(null); });
    document.body.append(dlg);
    dlg.showModal();
  });
}
