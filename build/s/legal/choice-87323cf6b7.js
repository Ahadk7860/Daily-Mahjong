// The switch for usage analytics on /cookies/ and in Settings: says whether analytics.js is
// recording in this browser and lets the visitor turn it on or off ('cm:analytics').
(function () {
  var KEY = 'cm:analytics';
  function read() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function askFirst() {
    try { return /^(Europe\/|Atlantic\/(Reykjavik|Canary|Madeira|Azores|Faroe)|Arctic\/)/.test(Intl.DateTimeFormat().resolvedOptions().timeZone || ''); } catch (e) { return false; }
  }
  function paint(box) {
    var status = box.querySelector('[data-choice-status]'), button = box.querySelector('[data-choice]');
    var choice = read(), gpc = navigator.globalPrivacyControl === true;
    var on = !gpc && choice !== 'off' && (choice === 'on' || !askFirst());
    status.textContent = gpc ? 'Usage analytics are off, because your browser sends Global Privacy Control.'
      : on ? 'Usage analytics are on in this browser.'
        : choice === 'off' ? 'Usage analytics are off in this browser.' : 'Usage analytics are off until you say yes.';
    button.hidden = gpc;
    button.textContent = on ? 'Turn analytics off' : 'Turn analytics on';
    button.onclick = function () {
      try { localStorage.setItem(KEY, on ? 'off' : 'on'); } catch (e) { /* storage blocked: nothing is recorded anyway */ }
      var bar = document.getElementById('cm-consent');
      if (bar) bar.remove();
      paint(box);
    };
  }
  function start() { Array.prototype.forEach.call(document.querySelectorAll('[data-analytics-choice]'), paint); }
  window.cmAnalyticsChoice = start;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
