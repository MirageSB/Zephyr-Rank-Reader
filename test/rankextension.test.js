'use strict';
// The rank reader's own Chrome extension (tools/rank-reader-extension), loaded unpacked in the reader's profile. Chrome is replaced by
// stand-ins; what is checked is what the extension may do: which pages it runs on, which calls it makes, and where the token lives.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '..', 'tools', 'rank-reader-extension');
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');
const TOKEN = 'a-reader-token-0123456789';
const TRACKER = 'https://rocketleague.tracker.network/rocket-league#zs-auto';

test('the manifest: Manifest V3, only Tracker pages, only this PC, and the token file is never a content script', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.strictEqual(m.manifest_version, 3);
  // this PC, and the league's own address (for when the site runs on a server and the reader still runs here: RANK_AGENT_SITE in run-rank-agent.ps1)
  assert.deepStrictEqual(m.host_permissions, ['http://127.0.0.1/*', 'http://localhost/*', 'https://zephyrseries.com/*']);
  assert.strictEqual(m.permissions, undefined, 'no extra permissions');
  assert.deepStrictEqual(m.content_scripts.length, 2);
  assert.deepStrictEqual(m.content_scripts[0].matches, ['https://rocketleague.tracker.network/*']);
  assert.deepStrictEqual(m.content_scripts[0].js, ['shim.js', 'reader.js'], 'the shim comes first, then the reader');
  assert.strictEqual(m.content_scripts[0].all_frames, undefined, 'top-level pages only');
  assert.strictEqual(m.content_scripts[0].run_at, 'document_idle');
  // the interactive "Verify you are human" box lives in Cloudflare's own iframe, which the Tracker page cannot reach
  assert.deepStrictEqual(m.content_scripts[1].matches, ['https://challenges.cloudflare.com/*']);
  assert.deepStrictEqual(m.content_scripts[1].js, ['turnstile.js']);
  assert.strictEqual(m.content_scripts[1].all_frames, true, 'the widget can be a frame inside a frame');
  assert.strictEqual(m.content_scripts[1].run_at, 'document_end');
  assert.strictEqual(m.background.service_worker, 'background.js');
  assert.ok(!JSON.stringify(m).includes('config.js'), 'config.js (the token) is read by the background script only');
  assert.strictEqual(m.web_accessible_resources, undefined, 'no page can fetch the extension\'s files');
  assert.ok(!read('shim.js').includes('Bearer') && !/ZS_CONFIG/.test(read('shim.js').replace(/\/\/.*$/gm, '')), 'the page-side script never has the token');
});

function background({ config = { site: 'http://127.0.0.1:3000', token: TOKEN }, fetchImpl } = {}) {
  const calls = [];
  const listeners = [];
  const sandbox = {
    self: null, importScripts() { sandbox.self.ZS_CONFIG = config; },
    chrome: { runtime: { id: 'EXT', onMessage: { addListener: (fn) => listeners.push(fn) } } },
    fetch: async (url, init) => { calls.push({ url, init }); return fetchImpl ? fetchImpl(url, init) : { status: 200, text: async () => '{"ok":true}' }; },
    AbortSignal, JSON, String, Promise
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('background.js'), sandbox);
  const ask = (msg, sender = { id: 'EXT', url: 'https://rocketleague.tracker.network/rocket-league/profile/epic/x/overview' }) => new Promise((resolve) => {
    const keep = listeners[0](msg, sender, (res) => resolve(res));
    if (keep !== true) resolve('ignored');
  });
  return { calls, ask };
}

test('the widget script clicks one visible checkbox, skips a checked or hidden one, and stops after two tries', () => {
  const box = (checked, w) => ({ checked, clicks: 0, matches: (q) => q.indexOf('checkbox') >= 0, getBoundingClientRect: () => ({ width: w, height: 20, left: 5, top: 5 }), click() { this.clicks++; }, dispatchEvent() {} });
  const run = (boxes, success) => {
    const win = { document: { querySelectorAll: () => boxes, querySelector: () => (success ? {} : null) }, MouseEvent: function () {}, setInterval: () => 1, clearInterval() {}, setTimeout: (fn) => fn() };
    win.window = win;
    vm.createContext(win);
    vm.runInContext(read('turnstile.js'), win);
    return win.zsTurnstile;
  };
  const hidden = box(false, 0); const shown = box(false, 20); const done = box(true, 20);
  const a = run([hidden]); a.tick();
  assert.strictEqual(hidden.clicks, 0, 'a hidden box is not the widget');
  const b = run([done]); b.tick();
  assert.strictEqual(done.clicks, 0, 'already verified: nothing to click');
  const c = run([hidden, shown]); c.tick(); c.tick(); c.tick();
  assert.strictEqual(shown.clicks, 2, 'clicked, then one retry, then stops');
  const verified = box(false, 20); const d = run([hidden, verified], true); d.tick();
  assert.strictEqual(verified.clicks, 0, 'the widget already shows its tick');
});

test('the background script adds the token, calls only the four reader endpoints with their own methods, and ignores everyone else', async () => {
  const b = background();
  const job = await b.ask({ zsApi: true, method: 'GET', path: '/api/rank-agent/job?limit=60', body: '' });
  assert.deepStrictEqual({ ...job }, { status: 200, body: '{"ok":true}' });
  assert.strictEqual(b.calls[0].url, 'http://127.0.0.1:3000/api/rank-agent/job?limit=60');
  assert.strictEqual(b.calls[0].init.headers.Authorization, `Bearer ${TOKEN}`);
  assert.strictEqual(b.calls[0].init.body, undefined);
  await b.ask({ zsApi: true, method: 'POST', path: '/api/rank-agent/results', body: '{"v":1}' });
  assert.deepStrictEqual([b.calls[1].init.method, b.calls[1].init.headers['Content-Type'], b.calls[1].init.body], ['POST', 'application/json', '{"v":1}']);
  await b.ask({ zsApi: true, method: 'POST', path: '/api/rank-agent/done', body: '{}' });
  await b.ask({ zsApi: true, method: 'GET', path: '/api/rank-agent/ping', body: '' });
  assert.strictEqual(b.calls.length, 4);

  for (const [m, p] of [['POST', '/api/rank-agent/job'], ['GET', '/api/rank-agent/results'], ['GET', '/admin'], ['GET', '/api/rank-agent/status'], ['DELETE', '/api/rank-agent/done'], ['GET', '//evil.example/api/rank-agent/job']]) {
    const r = await b.ask({ zsApi: true, method: m, path: p, body: '' });
    assert.strictEqual(r.status, 403, `${m} ${p}`);
  }
  assert.strictEqual((await b.ask({ zsApi: true, method: 'POST', path: '/api/rank-agent/results', body: 'x'.repeat(2 * 1024 * 1024 + 1) })).status, 403, 'too large');
  assert.strictEqual(b.calls.length, 4, 'refused calls never reach the site');

  assert.strictEqual(await b.ask({ zsApi: true, method: 'GET', path: '/api/rank-agent/job', body: '' }, { id: 'SOMEONE-ELSE', url: 'https://rocketleague.tracker.network/' }), 'ignored', 'another extension');
  assert.strictEqual(await b.ask({ zsApi: true, method: 'GET', path: '/api/rank-agent/job', body: '' }, { id: 'EXT', url: 'https://evil.example/' }), 'ignored', 'a page that is not Tracker');
  assert.strictEqual(await b.ask({ zsApi: true, method: 'GET', path: '/api/rank-agent/job', body: '' }, { id: 'EXT' }), 'ignored', 'no page address');
  assert.strictEqual(await b.ask({ method: 'GET', path: '/api/rank-agent/job' }), 'ignored', 'not a reader message');
  assert.strictEqual(b.calls.length, 4);
});

test('the background script: no token or no address means nothing is sent; a site that is down is a 502', async () => {
  const none = background({ config: { site: 'http://127.0.0.1:3000', token: '' } });
  assert.strictEqual((await none.ask({ zsApi: true, method: 'GET', path: '/api/rank-agent/job', body: '' })).status, 403);
  assert.strictEqual(none.calls.length, 0);
  const down = background({ fetchImpl: async () => { throw new Error('refused'); } });
  assert.strictEqual((await down.ask({ zsApi: true, method: 'GET', path: '/api/rank-agent/ping', body: '' })).status, 502);
});

test('the page-side shim gives reader.js the Tampermonkey functions and passes its calls on without the token', async () => {
  const sent = [];
  const win = { setTimeout, clearTimeout, URL, String, Object };
  win.self = win;
  win.chrome = { runtime: { lastError: null, sendMessage: (msg, cb) => { sent.push(msg); cb({ status: 200, body: '{"players":[]}' }); } } };
  vm.createContext(win);
  vm.runInContext(read('shim.js'), win);
  assert.strictEqual(typeof win.GM_xmlhttpRequest, 'function');
  assert.strictEqual(win.GM_getValue('site', 'x'), 'http://127.0.0.1');
  assert.strictEqual(win.GM_getValue('token', ''), 'held-by-the-extension');
  assert.strictEqual(win.GM_getValue('other', 'fallback'), 'fallback');
  win.GM_setValue('token', 'changed');
  assert.strictEqual(win.GM_getValue('token', ''), 'held-by-the-extension');
  const res = await new Promise((resolve) => win.GM_xmlhttpRequest({ method: 'GET', url: 'http://127.0.0.1/api/rank-agent/job?limit=60', headers: { Authorization: 'Bearer nope' }, onload: resolve, onerror: () => resolve('error') }));
  assert.deepStrictEqual({ ...res }, { status: 200, responseText: '{"players":[]}' });
  assert.deepStrictEqual({ ...sent[0] }, { zsApi: true, method: 'GET', path: '/api/rank-agent/job?limit=60', body: '' });
  await new Promise((resolve) => win.GM_xmlhttpRequest({ method: 'POST', url: 'http://127.0.0.1/api/rank-agent/results', data: '{"v":1}', onload: resolve }));
  assert.strictEqual(sent[1].body, '{"v":1}');
  assert.ok(!JSON.stringify(sent).includes('Bearer'), 'no Authorization header goes anywhere from the page side');
  // the background did not answer: an error, once
  win.chrome.runtime.sendMessage = (msg, cb) => { win.chrome.runtime.lastError = { message: 'gone' }; cb(undefined); };
  let errors = 0;
  await new Promise((resolve) => win.GM_xmlhttpRequest({ method: 'GET', url: 'http://127.0.0.1/api/rank-agent/ping', onload: () => resolve(), onerror: () => { errors++; resolve(); } }));
  assert.strictEqual(errors, 1);
  // a bad address
  let bad = false;
  win.GM_xmlhttpRequest({ method: 'GET', url: 'not a url', onerror: () => { bad = true; } });
  assert.ok(bad);
  // a timeout when nothing answers
  win.chrome.runtime.sendMessage = () => {};
  const timedOut = await new Promise((resolve) => win.GM_xmlhttpRequest({ method: 'GET', url: 'http://127.0.0.1/api/rank-agent/ping', timeout: 30, ontimeout: () => resolve('timeout'), onerror: () => resolve('error') }));
  assert.strictEqual(timedOut, 'timeout');
});

test('the generated files are never committed (config.js holds the token) and the launcher refreshes the folder before every run', () => {
  const top = path.join(__dirname, '..', '..', '..', '.gitignore');
  if (fs.existsSync(top)) {
    const ig = fs.readFileSync(top, 'utf8');
    assert.ok(/rank-reader-extension\/config\.js/.test(ig) && /rank-reader-extension\/reader\.js/.test(ig));
  }
  const ps = fs.readFileSync(path.join(__dirname, '..', 'tools', 'run-rank-agent.ps1'), 'utf8');
  assert.ok(/function Update-Extension/.test(ps) && /tracker-ranks\.user\.js/.test(ps) && /config\.js/.test(ps));
  assert.ok(ps.indexOf('Update-Extension\r\n') > 0 || /\nUpdate-Extension\s*\n/.test(ps), 'called before a run');
  assert.ok(!/remote-debugging|enable-automation|AutomationControlled/.test(ps.replace(/#.*$/gm, '')), 'the reader\'s Chrome is an ordinary Chrome: no control port, no automation switches');
  assert.ok(!/remote-debugging|enable-automation/.test(read('background.js') + read('shim.js') + read('manifest.json')));
});
