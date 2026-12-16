'use strict';
// The clearance helper: its own small extension, loaded next to the rank reader's. It runs inside the check's frame, which
// the reader's extension cannot reach, and answers the one-box check when one is put up.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '..', 'tools', 'clearance-extension');
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

test('the helper is a separate extension: one content script, the check\'s own frame, nothing else', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.strictEqual(m.manifest_version, 3);
  assert.deepStrictEqual(m.content_scripts, [{
    matches: ['https://challenges.cloudflare.com/*'],
    js: ['press.js'],
    all_frames: true,
    run_at: 'document_end'
  }]);
  assert.strictEqual(m.permissions, undefined, 'no extra permissions');
  assert.strictEqual(m.host_permissions, undefined);
  assert.strictEqual(m.background, undefined);
  assert.strictEqual(m.web_accessible_resources, undefined);
});

test('it answers one visible, unticked box, skips a checked or hidden one, and stops after two tries', () => {
  const box = (checked, w) => ({ checked, clicks: 0, matches: (q) => q.indexOf('checkbox') >= 0, getBoundingClientRect: () => ({ width: w, height: 20, left: 5, top: 5 }), click() { this.clicks++; }, dispatchEvent() {} });
  const run = (boxes, success) => {
    const win = { document: { querySelectorAll: () => boxes, querySelector: () => (success ? {} : null) }, MouseEvent: function () {}, setInterval: () => 1, clearInterval() {}, setTimeout: (fn) => fn() };
    win.window = win;
    vm.createContext(win);
    vm.runInContext(read('press.js'), win);
    return win.zsClearance;
  };
  const hidden = box(false, 0); const shown = box(false, 20);
  const a = run([hidden]); a.tick();
  assert.strictEqual(hidden.clicks, 0, 'a hidden box is not the check');
  const done = box(true, 20); const b = run([done]); b.tick();
  assert.strictEqual(done.clicks, 0, 'already answered: nothing to press');
  const c = run([hidden, shown]); c.tick(); c.tick(); c.tick();
  assert.strictEqual(shown.clicks, 2, 'pressed, then one retry, then stops');
  const verified = box(false, 20); const d = run([hidden, verified], true); d.tick();
  assert.strictEqual(verified.clicks, 0, 'the check already shows its tick');
});
