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
// Nothing is sent from localhost (unless the page names its own Supabase project), from automated
// browsers, or when the browser sends Global Privacy Control.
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
  var off = !url || !key || nav.webdriver || nav.globalPrivacyControl === true || /[?&]notrack\b/.test(loc.search);

  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function uuid() {
    if (w.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
  }

  var visitor = store('cm:visitor');
  var isNew = !visitor;
  if (isNew) { visitor = uuid(); store('cm:visitor', visitor); }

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
    var body = { p_visitor: visitor, p_name: name, p_path: loc.pathname.slice(0, 200), p_props: props || {} };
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

  send('page_view', {});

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
})();
