'use strict';
// The clearance helper: its own small extension, loaded next to the rank reader's. It measures the check's card on the page
// and asks its background script for one real mouse press inside it, because the card hides its box in a closed shadow root.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '..', 'tools', 'clearance-extension');
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');

test('the helper is a separate extension: one content script on Tracker, a press in the background, nothing else', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.strictEqual(m.manifest_version, 3);
  assert.deepStrictEqual(m.permissions, ['debugger'], 'the only permission: to send one real press');
  assert.deepStrictEqual(m.content_scripts, [{
    matches: ['https://rocketleague.tracker.network/*'],
    js: ['press.js'],
    run_at: 'document_idle'
  }]);
  assert.strictEqual(m.background.service_worker, 'background.js');
  assert.strictEqual(m.host_permissions, undefined);
  assert.ok(!JSON.stringify(m).includes('127.0.0.1'), 'it does not know about the league site');
});

test('the background sends a moved, pressed, released sequence and detaches again', async () => {
  const sent = [];
  let detached = false;
  const sandbox = {
    chrome: {
      runtime: { lastError: null, onMessage: { addListener: (fn) => { sandbox.listener = fn; } } },
      debugger: {
        attach: (target, v, cb) => cb(),
        detach: (target, cb) => { detached = true; cb && cb(); },
        sendCommand: (target, method, params, cb) => { sent.push([method, params.type, params.x, params.y]); cb && cb(); }
      }
    },
    Promise, Object, Math, setTimeout
  };
  vm.createContext(sandbox);
  vm.runInContext(read('background.js'), sandbox);
  const reply = await new Promise((resolve) => {
    const keep = sandbox.listener({ zs: 'zs-clearance', press: true, points: [{ x: 120.4, y: 245.6 }, { x: 130, y: 245 }] }, { tab: { id: 7 } }, resolve);
    assert.strictEqual(keep, true, 'the answer comes later');
  });
  assert.strictEqual(reply.ok, true);
  assert.deepStrictEqual(sent.map((s) => s[1]), ['mouseMoved', 'mouseMoved', 'mousePressed', 'mouseReleased'], 'travel, then one press');
  assert.deepStrictEqual([sent[0][2], sent[0][3]], [120, 246], 'whole pixels, first step');
  assert.deepStrictEqual([sent[2][2], sent[2][3]], [130, 245], 'the press lands on the last point of the path');
  assert.ok(detached, 'the debugger is let go again');
});

test('it presses once per tick at most twice, only while the check is pending, and aims at the box', () => {
  const run = (opts) => {
    const press = [];
    const rect = { left: 100, top: 200, width: 320, height: 91 };
    const input = opts.noField ? null : { value: opts.token || '', getBoundingClientRect: () => rect, closest: () => ({ getBoundingClientRect: () => rect }) };
    const doc = {
      body: { innerText: opts.text || '' },
      querySelector: (sel) => (sel.indexOf('iframe') >= 0 ? null : input),
      querySelectorAll: () => (input ? [input] : [])
    };
    const win = {
      document: doc,
      chrome: { runtime: { sendMessage: (m) => press.push(m) } },
      zsClearanceTest: true,
      setInterval: () => 1, clearInterval: () => {}, Date, Math, String, RegExp
    };
    win.window = win;
    vm.createContext(win);
    vm.runInContext(read('press.js'), win);
    return { press, tick: () => win.zsClearance && win.zsClearance.tick() };
  };
  // the script runs its own loop; drive it by hand through a captured tick when exported, else by the first run
  const pending = run({ text: 'Verify you are human' });
  pending.tick();   // the card has to be still for one tick before it is pressed
  assert.strictEqual(pending.press.length, 1, 'one press once the card is steady');
  const p0 = pending.press[0];
  const pts = p0.points;
  assert.ok(pts.length >= 4 && pts.length <= 8, 'a short path, not a jump');
  const end = pts[pts.length - 1];
  assert.ok(end.x > 112 && end.x < 132 && end.y > 233 && end.y < 257, 'lands inside the box, not on a fixed spot');
  assert.strictEqual(p0.zs, 'zs-clearance');

  assert.deepStrictEqual(pending.press.length, 1, 'one press per card fit');
  const other = run({ text: 'Verify you are human' }); other.tick(); other.tick();
  const a = pending.press[0].points.slice(-1)[0], b = other.press[0].points.slice(-1)[0];
  assert.ok(Math.abs(a.x - b.x) > 0.001 || Math.abs(a.y - b.y) > 0.001, 'a different landing point every time');

  const answered = run({ token: 'XXXX.DUMMY.TOKEN.XXXX' }); answered.tick(); answered.tick();
  assert.strictEqual(answered.press.length, 0, 'already answered: hands off');

  const quiet = run({ text: 'Rocket League Stats', noField: true }); quiet.tick(); quiet.tick();
  assert.strictEqual(quiet.press.length, 0, 'no check on the page: hands off');
});
