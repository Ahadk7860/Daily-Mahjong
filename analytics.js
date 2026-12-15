// First-party usage analytics for the team dashboard (dashboard.cloudmahjong.com).
//
// Loaded by i18n-boot.js on every page, so no page (the landing page included) needs its own tag.
// Events go straight to our own Supabase through the public track() function; no third-party
// script runs. Each browser gets a random visitor id in localStorage. Its first visit records where
// it came from (UTM tags, whether an ad click id was present, the referring site), once.
// When the browser has a Supabase session, it is sent along so the visitor is tied to that player.
//
// Other scripts report steps with window.cmTrack(name, props) (i18n-boot.js queues calls made
// before this file loads). Names the database does not know are dropped there.
//
// Every event carries a session id kept in sessionStorage: a new visit starts after 30 minutes
// without activity, or at midnight Hong Kong time. The first page of a visit records that visit's
// own tags and referring site, so a returning player's later visits are credited correctly.
//
// Every click on a link or button is recorded by a stable name: the element's data-track, else
// its id, else its label (trimmed). Typed text is never read. On the game table only the action
// (Discard, Pung, Win...) is kept, never which tile. While the tab is visible and in use, a small
// heartbeat every 60 seconds measures real time on the site. Page load time and uncaught
// JavaScript errors (message only) are sent too, so a broken button shows up as an error.
//
// Nothing is sent from localhost (unless the page names its own Supabase project), from automated
// browsers, when the browser sends Global Privacy Control, or when the visitor turned analytics
// off (/cookies/ and Settings keep that choice in 'cm:analytics'). In Europe and the UK (told by
// the browser's time zone) nothing is sent, and no visitor id is made, until the visitor says yes
// to the small prompt at the foot of the page.
(function () {
  var w = window, d = document, nav = navigator, loc = location;
  var queued = (w.cmTrack && w.cmTrack.q) || [];

  function meta(name) {
    var m = d.querySelector('meta[name="' + name + '"]');
    return m && m.getAttribute('content');
  }
  var cfg = w.MAHJONG8_CONFIG || {};
  var url = cfg.supabaseUrl || meta('mahjong8:supabase-url');
  var key = cfg.supabaseAnonKey || meta('mahjong8:supabase-anon-key');
  var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(loc.hostname);
  if (!url) {
    if (local) url = null;
    else { url = 'https://jmrtabokpufywnqryojw.supabase.co'; key = 'sb_publishable_lYGCnU7awNXT1zk8YaFncA_H5m2YBaj'; }
  }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }

  // The visitor's own choice, and whether the law where they seem to be wants a yes first.
  var choice = store('cm:analytics');
  var zone = '';
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { zone = ''; }
  var askFirst = /^(Europe\/|Atlantic\/(Reykjavik|Canary|Madeira|Azores|Faroe)|Arctic\/)/.test(zone);
  var blocked = !url || !key || nav.webdriver || nav.globalPrivacyControl === true || /[?&]notrack\b/.test(loc.search);
  var waiting = !blocked && askFirst && choice !== 'on' && choice !== 'off';
  var off = blocked || choice === 'off' || waiting;
  if (off && !waiting) return;
  if (waiting) { consentPrompt(); return; }
  run();

  // Asks once, at the foot of the page. "Allow" starts recording from this page on.
  function consentPrompt() {
    var show = function () {
      if (d.getElementById('cm-consent') || !d.body) return;
      var bar = d.createElement('div');
      bar.id = 'cm-consent';
      bar.setAttribute('role', 'region');
      bar.setAttribute('aria-label', 'Usage analytics');
      bar.style.cssText = 'position:fixed;z-index:2147483000;left:12px;right:12px;bottom:12px;max-width:560px;margin:0 auto;padding:14px 16px;'
        + 'display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;border:1px solid #9fd5af66;border-radius:14px;background:#0b1c13;'
        + 'color:#f1ebd8;font:14px/1.45 Arial,Helvetica,sans-serif;box-shadow:0 18px 50px #000b';
      var text = d.createElement('p');
      text.style.cssText = 'margin:0;flex:1 1 260px';
      text.appendChild(d.createTextNode('May we measure how this site is used? Our own analytics only: no ads, no other companies.'));
      var more = d.createElement('a');
      more.href = '/cookies/'; more.textContent = 'Cookies and tracking';
      more.style.cssText = 'display:block;color:#b2e7c1;text-decoration:underline';
      text.appendChild(more);
      var btn = function (label, value, solid) {
        var b = d.createElement('button');
        b.type = 'button'; b.textContent = label;
        b.style.cssText = 'min-height:40px;padding:0 18px;border-radius:99px;font:600 14px Arial,Helvetica,sans-serif;cursor:pointer;'
          + (solid ? 'border:1px solid #f3eedc;background:#f3eedc;color:#14291e' : 'border:1px solid #9fd5af66;background:transparent;color:#f1ebd8');
        b.addEventListener('click', function () {
          store('cm:analytics', value);
          bar.remove();
          if (w.cmAnalyticsChoice) w.cmAnalyticsChoice();
          if (value === 'on') { off = false; run(); }
        });
        return b;
      };
      // The two answers weigh the same: neither is hidden or made harder to press.
      bar.appendChild(text); bar.appendChild(btn('No thanks', 'off', false)); bar.appendChild(btn('Allow', 'on', false));
      d.body.appendChild(bar);
    };
    if (d.body) show(); else d.addEventListener('DOMContentLoaded', show);
  }

  function run() {

  function uuid() {
    if (w.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
  }

  var visitor = store('cm:visitor');
  var isNew = !visitor;
  if (isNew) { visitor = uuid(); store('cm:visitor', visitor); }

  // A friend's invite link (?ref=<username>, from the "Bring your table" panel). The first one is
  // kept on this browser for 30 days, so it survives sign-up (Google and email links come back to
  // the same site). The database credits the inviter when this visitor signs up.
  var inviteRef = null;
  (function () {
    var r = new URLSearchParams(loc.search).get('ref');
    if (!r || !/^[A-Za-z0-9-]{1,16}$/.test(r)) return;
    var old = null;
    try { old = JSON.parse(store('cm:invite') || 'null'); } catch (e) { old = null; }
    if (!old || !old.ref || Date.now() - (old.at || 0) > 30 * 864e5) store('cm:invite', JSON.stringify({ ref: r, at: Date.now() }));
    inviteRef = r;
  })();

  // Where this browser came from, sent with its events until the database has it.
  var first = null;
  if (isNew || store('cm:first-sent') !== '1') {
    var q = new URLSearchParams(loc.search), ref = '';
    try { if (d.referrer && new URL(d.referrer).hostname !== loc.hostname) ref = d.referrer.slice(0, 300); } catch (e) { /* no referrer */ }
    var wide = Math.min(screen.width, screen.height);
    first = {
      source: q.get('utm_source') || '', medium: q.get('utm_medium') || '',
      campaign: q.get('utm_campaign') || '', content: q.get('utm_content') || '',
      fbclid: q.has('fbclid'), referrer: ref, path: loc.pathname,
      device: wide < 600 ? 'phone' : wide < 900 ? 'tablet' : 'desktop',
      region: (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } })(),
    };
  }

  // The visit: a new one after 30 minutes idle, or when the Hong Kong date changes.
  var SESSION_IDLE = 30 * 60 * 1000;
  function hkDay(t) { return new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 10); }
  function sget(k) { try { return sessionStorage.getItem(k) || localStorage.getItem(k); } catch (e) { return null; } }
  function sset(k, v) { try { sessionStorage.setItem(k, v); localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  var visit = null, newVisit = false;
  function session() {
    var now = Date.now();
    if (!visit) {
      try { visit = JSON.parse(sget('cm:visit') || 'null'); } catch (e) { visit = null; }
    }
    if (!visit || !visit.id || now - visit.last > SESSION_IDLE || hkDay(visit.last) !== hkDay(now)) {
      visit = { id: uuid(), last: now };
      newVisit = true;
    }
    visit.last = now;
    sset('cm:visit', JSON.stringify(visit));
    return visit.id;
  }

  // The signed-in (or guest) Supabase session saved by supabase-js, if any and not expired.
  function bearer() {
    try {
      var ref = url.replace(/^https:\/\/([^.]+)\..*$/, '$1');
      var s = JSON.parse(localStorage.getItem('sb-' + ref + '-auth-token') || 'null');
      if (s && s.access_token && (!s.expires_at || s.expires_at * 1000 > Date.now() + 5000)) return s.access_token;
    } catch (e) { /* none */ }
    return null;
  }

  function send(name, props, unloading) {
    if (off) return;
    var body = { p_visitor: visitor, p_name: name, p_path: loc.pathname.slice(0, 200), p_props: props || {}, p_session: session() };
    if (first) body.p_first = first;
    var token = bearer();
    var post = function (auth) {
      return fetch(url + '/rest/v1/rpc/track', {
        method: 'POST', keepalive: !!unloading,
        headers: { 'Content-Type': 'application/json', apikey: key, Authorization: 'Bearer ' + (auth || key) },
        body: JSON.stringify(body),
      });
    };
    post(token).then(function (r) {
      // A session the server no longer accepts: send it again without one.
      if (r.status === 401 && token) return post(null);
      return r;
    }).then(function (r) {
      if (r && r.ok && first) { first = null; store('cm:first-sent', '1'); }
    }).catch(function () { /* analytics never breaks a page */ });
  }

  w.cmTrack = function (name, props) { send(String(name), props); };
  for (var i = 0; i < queued.length; i++) w.cmTrack.apply(null, queued[i]);

  // The first page of a visit says where this visit came from (tags, or the site that linked here).
  session();
  var pv = {};
  if (newVisit) {
    var vq = new URLSearchParams(loc.search), vref = '';
    try { if (d.referrer && new URL(d.referrer).hostname !== loc.hostname) vref = d.referrer.slice(0, 300); } catch (e) { /* none */ }
    if (vq.get('utm_source')) {
      pv.src = vq.get('utm_source').slice(0, 100); pv.med = (vq.get('utm_medium') || '').slice(0, 100);
      pv.cmp = (vq.get('utm_campaign') || '').slice(0, 200);
    }
    if (vref) pv.ref = vref;
  }
  send('page_view', pv);
  if (inviteRef) send('invite_link_visit', { ref: inviteRef });

  // Page load time, once the page has finished loading.
  function perf() {
    try {
      var n = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      var ms = n ? n.loadEventEnd || n.domContentLoadedEventEnd : 0;
      if (ms > 0 && ms < 600000) send('perf', { ms: Math.round(ms) });
    } catch (e) { /* no timing */ }
  }
  if (d.readyState === 'complete') setTimeout(perf, 0); else w.addEventListener('load', function () { setTimeout(perf, 0); });

  // Uncaught errors, message and file only, at most 5 per page.
  var errs = 0;
  w.addEventListener('error', function (ev) {
    if (errs >= 5 || !ev || !ev.message) return;
    errs++;
    var src = (ev.filename || '').replace(/^https?:\/\/[^/]+/, '').slice(0, 80);
    send('js_error', { message: String(ev.message).slice(0, 200), file: src, line: ev.lineno || 0 });
  });
  w.addEventListener('unhandledrejection', function (ev) {
    if (errs >= 5) return;
    errs++;
    var r = ev && ev.reason;
    send('js_error', { message: String((r && r.message) || r || 'Unhandled rejection').slice(0, 200), file: 'promise' });
  });

  // A heartbeat every 60 s (props.s says so) while the page is visible and the player moved, typed
  // or played in the last minute and a half. Time on site is counted from these, so an idle open tab is not a long visit.
  var lastActive = Date.now();
  ['pointerdown', 'pointermove', 'keydown', 'scroll', 'touchstart', 'wheel'].forEach(function (t) {
    w.addEventListener(t, function () { lastActive = Date.now(); }, { passive: true, capture: true });
  });
  setInterval(function () {
    if (!d.hidden && Date.now() - lastActive < 90000) send('heartbeat', { s: 60 });
  }, 60000);

  // Seconds the page was actually on screen, sent each time it is hidden.
  var shownAt = d.hidden ? 0 : Date.now(), shown = 0;
  d.addEventListener('visibilitychange', function () {
    if (d.hidden) {
      if (shownAt) shown += Date.now() - shownAt;
      shownAt = 0;
      if (shown >= 1000) send('page_time', { seconds: Math.round(shown / 1000) }, true);
      shown = 0;
    } else shownAt = Date.now();
  });

  // Clicks on the steps that lead to playing. An element can name itself with data-track="Label".
  d.addEventListener('click', function (ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest('a,button') : null;
    if (!el) return;
    var label = el.getAttribute('data-track');
    var href = el.getAttribute('href') || '';
    var text = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (/\.ics\b|calendar\.google|^webcal:/.test(href) || el.hasAttribute('download') && /calendar/.test(text)) {
      send('reminders_set', { kind: 'calendar' });
      return;
    }
    if (!label) {
      if (/sign ?up|join free|create account|get started/.test(text)) label = 'Sign up';
      else if (/log ?in|sign ?in/.test(text)) label = 'Log in';
      else if (/^\/(play|new|r\/|lobby|tournaments)/.test(href.replace(/^https?:\/\/[^/]+/, '')) || /^play\b|play now|play free|enter/.test(text)) label = 'Play';
    }
    if (label) send('cta_click', { label: label.slice(0, 40) });
    navClick(el);
  }, true);

  // Every click on a link, button or anything marked data-track, by a stable name.
  var lastClick = { el: null, at: 0 };
  var TABLE_ZONE = '#rack,#stage,#stage2d,.rack,.hand,[data-tiles],[data-no-track]';
  var TILE_WORDS = /\b(dots?|bamboos?|bams?|characters?|craks?|circles?|dragons?|winds?|flowers?|seasons?|joker)\b/i;
  function clickName(el) {
    if (el.hasAttribute('data-track')) return el.getAttribute('data-track');
    if (el.closest(TABLE_ZONE)) return null;                       // a tile: never which one
    var act = el.closest('#actions,.actions');
    var label = el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.value || '';
    label = String(label).replace(/\s+/g, ' ').trim();
    if (act || TILE_WORDS.test(label)) {
      var word = (el.getAttribute('data-act') || label).split(/[ ·]/)[0];
      return word && !TILE_WORDS.test(word) ? word : null;
    }
    if (el.id && !/^[0-9a-f-]{16,}$/i.test(el.id)) return '#' + el.id + (label ? ' ' + label.slice(0, 30) : '');
    if (!label && el.tagName === 'A') {
      try { label = new URL(el.href, loc.href).pathname; } catch (e) { label = ''; }
    }
    return label ? label.slice(0, 40) : null;
  }
  function clickPlace(el) {
    var tests = [['dialog,[role=dialog]', 'dialog'], ['.rail-fly', 'play_popup'], ['.site-menu', 'menu'],
      ['[class*="rail"]', 'side_rail'], ['.status-line', 'status_bar'], ['header,.navbar,.main-nav,.bar', 'header'],
      ['footer,.dock', 'footer'], ['nav', 'nav'], ['table,[role=table]', 'table'], ['form', 'form']];
    for (var i = 0; i < tests.length; i++) if (el.closest(tests[i][0])) return tests[i][1];
    return 'page';
  }
  d.addEventListener('click', function (ev) {
    var el = ev.target && ev.target.closest
      ? ev.target.closest('a,button,summary,[role=button],[role=tab],[role=switch],[role=menuitem],[data-track],input[type=submit],input[type=button]')
      : null;
    if (!el) return;
    var now = Date.now();
    if (lastClick.el === el && now - lastClick.at < 1000) return;   // a double tap counts once
    lastClick = { el: el, at: now };
    var name = clickName(el);
    if (!name) return;
    var props = { name: name, place: clickPlace(el) };
    if (el.tagName === 'A' && el.href) {
      try { var u = new URL(el.href, loc.href); props.to = u.origin === loc.origin ? u.pathname.slice(0, 80) : u.hostname; } catch (e) { /* bad link */ }
    }
    send('click', props, el.tagName === 'A');
  }, true);

  // Which tab a site link leads to, and where on the page it was (menu, side rail, Play pop-up...).
  function tabOf(u) {
    var p = u.pathname;
    if (/^\/play\/?$/.test(p) || /^\/r\//.test(p) || p === '/new') {
      if (u.searchParams.has('room') || /^\/r\//.test(p)) return 'play_room';
      return u.searchParams.has('new') || p === '/new' ? 'play_online' : 'play_bots';
    }
    var m = /^\/(home|lobby|tournaments|learn|rules|friends|inbox|profile|u|settings|account)(\/|$)/.exec(p);
    if (!m) return p === '/' ? 'landing' : null;
    return { lobby: 'play_menu', rules: 'learn', inbox: 'mailbox', u: 'profile' }[m[1]] || m[1];
  }
  function placeOf(el) {
    var tests = [['.rail-fly', 'play_popup'], ['.site-menu', 'menu'], ['[class*="rail"]', 'side_rail'],
      ['.status-line', 'status_bar'], ['header,.navbar,.main-nav', 'header'], ['footer', 'footer'],
      ['.lobby,[class*="lobby"]', 'play_page'], ['[class*="home"]', 'home']];
    for (var i = 0; i < tests.length; i++) if (el.closest(tests[i][0])) return tests[i][1];
    return 'page';
  }
  function navClick(el) {
    if (el.tagName !== 'A' || !el.href) return;
    var u;
    try { u = new URL(el.href, loc.href); } catch (e) { return; }
    if (u.origin !== loc.origin) return;
    var tab = tabOf(u);
    if (tab) send('nav_click', { tab: tab, place: placeOf(el) });
  }
  }
})();
