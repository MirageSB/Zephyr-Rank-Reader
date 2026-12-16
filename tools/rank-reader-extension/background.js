// The only place the reader token is used. The content script (shim.js + reader.js, on Tracker pages) asks for a call to the league
// site; this adds the token and makes the real request. Only the four reader endpoints are ever called, each with its own method,
// and only on the address in config.js (which run-rank-agent.ps1 writes from the site's .env: never committed).
importScripts('config.js'); // defines self.ZS_CONFIG = { site, token }

var ALLOWED = { '/api/rank-agent/ping': 'GET', '/api/rank-agent/job': 'GET', '/api/rank-agent/results': 'POST', '/api/rank-agent/done': 'POST' };
var MAX_BODY = 2 * 1024 * 1024;

function call(msg) {
  var cfg = self.ZS_CONFIG || {};
  var pathname = String(msg.path || '').split('?')[0];
  if (!cfg.site || !cfg.token || ALLOWED[pathname] !== msg.method || String(msg.body || '').length > MAX_BODY) {
    return Promise.resolve({ status: 403, body: JSON.stringify({ ok: false, error: 'Not allowed.' }) });
  }
  var init = { method: msg.method, headers: { Authorization: 'Bearer ' + cfg.token }, signal: AbortSignal.timeout(30000) };
  if (msg.method === 'POST') { init.headers['Content-Type'] = 'application/json'; init.body = msg.body; }
  return fetch(cfg.site + msg.path, init)
    .then(function (r) { return r.text().then(function (t) { return { status: r.status, body: t }; }); })
    .catch(function () { return { status: 502, body: JSON.stringify({ ok: false, error: 'The reader could not reach the league site.' }) }; });
}

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  // only from this extension's own content script, running on a Tracker page
  if (!msg || msg.zsApi !== true || !sender || sender.id !== chrome.runtime.id || !sender.url || sender.url.indexOf('https://rocketleague.tracker.network/') !== 0) return false;
  call(msg).then(sendResponse);
  return true; // the answer comes later
});
