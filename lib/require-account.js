// Every way to play needs an account: practice, a private room, a room link, joining a tournament.
// A visitor without one is sent to the sign-up page (/join/) and comes back to what they clicked.
//
// Two ways this file is used:
//   - Imported by site-nav.js on every site page: clicks on play links (Practice, Play with
//     friends, /new, /r/CODE, Join tonight, …) go through sign-up first.
//   - Loaded as a plain script in the <head> of /play/ with data-require="page": a visitor who
//     arrives there directly (a bookmark, a shared room link) is sent to sign up before the table
//     loads.
// A plain script, not a module, so the table page can run it before anything else. It only reads
// what supabase-js saved in this browser; the server still checks the account for real.
//
// Local development keeps working without an account: on localhost the page check is skipped
// unless the address has ?gate, and any page given ?token= (the dev and test token) is let in.
(function () {
  var JOIN = '/join/';

  // A full (not guest) Supabase session saved in this browser. supabase-js keeps it under
  // sb-<project>-auth-token; a refresh token there means it can be renewed even if expired.
  function hasFullAccount() {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (!/^sb-.+-auth-token$/.test(key)) continue;
        var saved = JSON.parse(localStorage.getItem(key) || 'null');
        if (saved && saved.user && saved.user.is_anonymous !== true && (saved.refresh_token || saved.access_token)) return true;
      }
    } catch (e) { /* storage blocked or unreadable: no account */ }
    return false;
  }

  // Where to come back to after signing up: only a path on this site.
  function safeNext(raw) {
    var s = String(raw || '');
    if (s.charAt(0) !== '/' || s.charAt(1) === '/' || s.charAt(1) === '\\') return '/lobby/';
    if (s.indexOf(JOIN) === 0) return '/lobby/';
    return s;
  }

  function joinUrl(next) { return JOIN + '?next=' + encodeURIComponent(safeNext(next)); }

  // Does following this address start a game? `url` is a URL object or string.
  function needsAccount(url) {
    var u;
    try { u = new URL(url, location.href); } catch (e) { return false; }
    if (u.origin !== location.origin) return false;
    var p = u.pathname;
    // The guided first lesson (?guide) is learning, not playing: no account needed.
    if (p === '/play' || p.indexOf('/play/') === 0) {
      return (p === '/play' || p === '/play/' || p === '/play/index.html') && !u.searchParams.has('guide');
    }
    if (p === '/american/play' || p === '/american/play/' || p === '/american/play/index.html') return true;
    if (p === '/new' || p === '/new/' || p.indexOf('/r/') === 0 || p === '/table' || p.indexOf('/table/') === 0) return true;
    if ((p === '/tournaments/' || p === '/tournaments') && u.searchParams.has('join')) return true;
    return false;
  }

  function here() { return location.pathname + location.search + location.hash; }

  // Clicks anywhere on the page: a play link, or anything marked data-needs-account.
  function onClick(event) {
    if (event.defaultPrevented || event.button > 0) return;
    var target = event.target && event.target.closest ? event.target.closest('a[href], [data-needs-account]') : null;
    if (!target) return;
    var href = target.hasAttribute('data-needs-account')
      ? (target.getAttribute('data-needs-account') || target.getAttribute('href') || here())
      : target.getAttribute('href');
    if (!target.hasAttribute('data-needs-account') && !needsAccount(href)) return;
    if (hasFullAccount()) return;
    var u = new URL(href, location.href);
    event.preventDefault();
    event.stopImmediatePropagation();
    location.href = joinUrl(u.origin === location.origin ? u.pathname + u.search + u.hash : '/lobby/');
  }

  var installed = false;
  function install() {
    if (installed || location.pathname.indexOf(JOIN) === 0) return;
    installed = true;
    document.addEventListener('click', onClick, true);
  }

  function exempt(params) {
    if (params.has('token') || params.has('guide')) return true;
    if (/^(localhost|127\.|\[::1\])/.test(location.hostname) && !params.has('gate')) return true;
    return false;
  }

  // Run on the page itself (the table): no account, no table.
  function requirePage() {
    if (exempt(new URLSearchParams(location.search)) || hasFullAccount()) return true;
    location.replace(joinUrl(here()));
    return false;
  }

  globalThis.cloudMahjongGate = { hasFullAccount: hasFullAccount, safeNext: safeNext, joinUrl: joinUrl,
    needsAccount: needsAccount, install: install, requirePage: requirePage };

  var me = document.currentScript;
  if (me && me.getAttribute('data-require') === 'page') {
    if (!requirePage()) document.documentElement.style.visibility = 'hidden';
  } else {
    install();
  }
})();
