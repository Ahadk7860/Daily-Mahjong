// Runs before the page paints (a plain script in <head>). It works out the language to show and,
// when that is not English, holds the page hidden for a moment so the English text never flashes
// by before i18n.js has swapped it. The page shows after 1.5 s whatever happens.
(function () {
  var lang = 'en';
  try {
    var saved = localStorage.getItem('cm:lang');
    if (saved === 'en' || saved === 'zh-Hans' || saved === 'yue') lang = saved;
    else {
      var list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'en'];
      for (var i = 0; i < list.length; i++) {
        var l = String(list[i]).toLowerCase();
        if (/^(yue|zh-(hk|mo|tw|hant))/.test(l)) { lang = 'yue'; break; }
        if (/^zh/.test(l)) { lang = 'zh-Hans'; break; }
        if (/^en/.test(l)) break;
      }
    }
  } catch (e) { /* storage blocked: English */ }
  var root = document.documentElement;
  root.dataset.lang = lang;
  // A returning signed-in player (the same check site-nav.js makes for the rail): marked before the
  // first paint so blocks meant only for visitors, such as the about text and FAQ on Play and
  // Tournaments, never flash in. site-nav.js keeps the mark right once sign-in has loaded.
  try {
    if (localStorage.getItem('cm:home') === '1') {
      var last = JSON.parse(localStorage.getItem('cm:last-profile'));
      for (var k = 0; last && k < localStorage.length; k++) {
        var key = localStorage.key(k);
        if (!/^sb-.+-auth-token$/.test(key)) continue;
        var saved = JSON.parse(localStorage.getItem(key));
        if (saved && saved.user && saved.user.id === last.id && saved.user.is_anonymous !== true) { root.classList.add('cm-in'); break; }
      }
    }
  } catch (e) { /* storage blocked: treat as a visitor */ }
  // Usage analytics (analytics.js): calls made before it loads wait in a queue. It loads after
  // the page has, so it never slows the first paint.
  window.cmTrack = window.cmTrack || function () { (window.cmTrack.q = window.cmTrack.q || []).push(arguments); };
  addEventListener('load', function () {
    var s = document.createElement('script');
    s.src = '/analytics.js'; s.async = true;
    document.head.appendChild(s);
  });
  if (lang === 'en') return;
  root.lang = lang === 'yue' ? 'yue-Hant-HK' : 'zh-Hans';
  root.classList.add('i18n-wait');
  var style = document.createElement('style');
  style.textContent = '.i18n-wait body{visibility:hidden}';
  document.head.appendChild(style);
  setTimeout(function () { root.classList.remove('i18n-wait'); }, 1500);
})();
