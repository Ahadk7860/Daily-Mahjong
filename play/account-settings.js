// Table settings follow a signed-in player from device to device.
//
// The table keeps its settings in this browser (localStorage 'mahjong3d', and 'mahjong-muted' for
// sound). When the browser also holds an account session, this copies them to the account's
// settings in Supabase a moment after each change, and on arrival takes the account's copy if it
// is newer. A copy from the account takes effect on the next visit; on a browser with no settings
// of its own it is applied at once with a single reload. With no account, nothing here runs and
// nothing is loaded.

const KEY = 'mahjong3d';
const AT = 'mahjong3d-at';            // when this browser's copy last changed (ms)
const MUTED = 'mahjong-muted';
const RELOADED = 'mahjong3d-synced';  // session flag: the one reload has happened

const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage may be unavailable */ } };

// Only what the table knows how to use, so a damaged or hostile copy can do no harm.
export function cleanTable(value) {
  const v = value && typeof value === 'object' ? value : {};
  const out = {};
  if (typeof v.tiles === 'string' && /^[a-z0-9-]{1,20}$/.test(v.tiles)) out.tiles = v.tiles;
  if (v.amTiles === 'ivory' || v.amTiles === 'white') out.amTiles = v.amTiles;
  if (typeof v.layout === 'string' && /^[a-z0-9-]{1,20}$/.test(v.layout)) out.layout = v.layout;
  if ([0, 1, 3].includes(v.faan)) out.faan = v.faan;
  if ([0, 1, 2].includes(v.skill)) out.skill = v.skill;
  if (v.view === '2d' || v.view === '3d') out.view = v.view;
  if (typeof v.large === 'boolean') out.large = v.large;
  if (typeof v.hints === 'boolean') out.hints = v.hints;
  // Keyboard controls: action -> one key, only known actions and short key names.
  if (v.keys && typeof v.keys === 'object') {
    const keys = {};
    for (const a of ['discard', 'left', 'right', 'tip', 'win', 'pung', 'chow', 'kong', 'pass', 'help', 'settings']) {
      const k = v.keys[a];
      if (typeof k === 'string' && k.length >= 1 && k.length <= 12) keys[a] = k;
    }
    if (Object.keys(keys).length) out.keys = keys;
  }
  return out;
}

// Which copy wins: 'push' (this browser's is newer or the account has none), 'pull', or 'same'.
export function decide(local, localAt, remote, remoteAt) {
  if (!remote || !Object.keys(remote).length) return 'push';
  if (JSON.stringify(cleanTable(local)) === JSON.stringify(cleanTable(remote))) return 'same';
  return (remoteAt || 0) > (localAt || 0) ? 'pull' : 'push';
}

/**
 * @param {{ settings: object, hadSettings: boolean, getAccount: () => Promise<any> }} opts
 * @returns {{ changed: () => void }} call changed() after every local save
 */
export function startSettingsSync({ settings, hadSettings, getAccount }) {
  let timer = null;
  let profiles = null;
  const snapshot = () => ({ table: cleanTable(settings), table_at: Number(read(AT)) || Date.now(), muted: read(MUTED) === 'true' });
  const push = async () => {
    try { profiles ??= (await getAccount()).profiles; await profiles.saveSettings(snapshot()); }
    catch (e) { console.warn('[settings] not saved to your account', e); }
  };
  const changed = () => {
    write(AT, String(Date.now()));
    clearTimeout(timer);
    timer = setTimeout(push, 2000);
  };

  (async () => {
    try {
      profiles = (await getAccount()).profiles;
      const remote = await profiles.getSettings();
      const what = decide(settings, hadSettings ? Number(read(AT)) || 1 : 0, cleanTable(remote?.table), Number(remote?.table_at) || 0);
      if (what === 'push') { if (hadSettings) await push(); return; }
      if (what !== 'pull') return;
      write(KEY, JSON.stringify({ ...settings, ...cleanTable(remote.table) }));
      write(AT, String(Number(remote.table_at) || Date.now()));
      if (typeof remote.muted === 'boolean') write(MUTED, String(remote.muted));
      // A browser with nothing of its own takes the account's settings straight away, once.
      let reloaded = true;
      try { reloaded = !!sessionStorage.getItem(RELOADED); sessionStorage.setItem(RELOADED, '1'); } catch { /* no reload without session storage */ }
      if (!hadSettings && !reloaded) location.reload();
    } catch (e) { console.warn('[settings] account copy not read', e); }
  })();

  return { changed };
}
