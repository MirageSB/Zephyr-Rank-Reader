// Supplies one real mouse press at coordinates the page-side script has measured.
//
// Why a press through the debugger rather than element.click(): the check draws itself inside a closed shadow root, so the
// page cannot see the box, and a click() on the box's host does not reach into it. A press sent as input goes through the
// browser's own hit-testing, exactly like a hand on the mouse, and lands wherever the box happens to be.
var ZS = 'zs-clearance';

chrome.runtime.onMessage.addListener(function (msg, sender, reply) {
  if (!msg || msg.zs !== ZS || msg.press !== true || !sender || !sender.tab) return false;
  var pts = Array.isArray(msg.points) && msg.points.length ? msg.points : [{ x: msg.x, y: msg.y }];
  press(sender.tab.id, pts).then(function (ok) { reply({ ok: ok }); });
  return true;   // reply comes later
});

function send(target, type, x, y, extra) {
  return new Promise(function (resolve) {
    chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent',
      Object.assign({ type: type, x: x, y: y, button: 'left', clickCount: 1 }, extra || {}), function () { resolve(); });
  });
}

function press(tabId, pts) {
  var target = { tabId: tabId };
  var chain = Promise.resolve();
  return new Promise(function (resolve) {
    chrome.debugger.attach(target, '1.3', function () {
      if (chrome.runtime.lastError) { resolve(false); return; }   // already attached, or no tab: try again next tick
      pts.forEach(function (pt) {
        var x = Math.round(pt.x), y = Math.round(pt.y);
        chain = chain
          .then(function () { return send(target, 'mouseMoved', x, y, { button: 'none', buttons: 0, clickCount: 0, pointerType: 'mouse' }); })
          .then(function () { return send(target, 'mousePressed', x, y, { buttons: 1, pointerType: 'mouse' }); })
          .then(function () { return new Promise(function (r) { setTimeout(r, 70); }); })
          .then(function () { return send(target, 'mouseReleased', x, y, { buttons: 0, pointerType: 'mouse' }); })
          .then(function () { return new Promise(function (r) { setTimeout(r, 140); }); });
      });
      chain.then(function () { chrome.debugger.detach(target, function () { resolve(true); }); });
    });
  });
}
