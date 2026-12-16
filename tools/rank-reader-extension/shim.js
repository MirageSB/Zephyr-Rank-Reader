// Gives reader.js (a copy of tools/tracker-ranks.user.js) the three Tampermonkey functions it uses, so the same file runs here.
// It runs in the extension's own isolated world: Tracker's page scripts cannot see it. The reader token is NOT here: calls to the
// league site go to the extension's background script (background.js), which adds the token and makes the real request.
(function () {
  'use strict';
  var cfg = { site: 'http://127.0.0.1', token: 'held-by-the-extension' }; // placeholders: the real address and token are in background.js
  self.GM_getValue = function (key, fallback) { return Object.prototype.hasOwnProperty.call(cfg, key) ? cfg[key] : fallback; };
  self.GM_setValue = function () { /* the address and token are fixed by the extension */ };
  self.GM_xmlhttpRequest = function (o) {
    var url;
    try { url = new URL(String(o && o.url)); } catch (e) { if (o && o.onerror) o.onerror(); return; }
    var method = (o && o.method) || 'GET';
    var timer = 0; var done = false;
    var finish = function (fn, arg) { if (done) return; done = true; clearTimeout(timer); if (fn) fn(arg); };
    if (o.timeout) timer = setTimeout(function () { finish(o.ontimeout); }, o.timeout);
    try {
      chrome.runtime.sendMessage({ zsApi: true, method: method, path: url.pathname + url.search, body: o.data === undefined ? '' : String(o.data) }, function (res) {
        if (chrome.runtime.lastError || !res) { finish(o.onerror); return; }
        finish(o.onload, { status: res.status, responseText: res.body });
      });
    } catch (e) { finish(o.onerror); }
  };
})();
