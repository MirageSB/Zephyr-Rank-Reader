// Runs on Tracker pages. It finds the check's card, and asks the background to put one real press on the box inside it.
// It never reads the check's answer and never fills anything in: the press only opens the box, Cloudflare does the rest.
(function () {
  'use strict';
  var ANSWER = true;        // false: leave the box alone, and a run reports the check like any other
  var MAX_PRESSES = 4;      // one is normal; the rest cover presses that land before the card is really there
  var presses = 0;
  var lastPress = 0;
  var lastRect = null;

  var text = function () { return (document.body && document.body.innerText) || ''; };
  var fields = function () { return Array.prototype.slice.call(document.querySelectorAll('input[name="cf-turnstile-response"]')); };
  // The first card still waiting for an answer (a page can hold more than one, e.g. an inline demo beside the real check).
  var waiting = function () {
    var a = fields();
    for (var i = 0; i < a.length; i++) if (!a[i].value) return a[i];
    return null;
  };
  // Either a response field is still empty, or the card says so (the card draws inside a closed shadow root, where the
  // page's innerText cannot see the words).
  var pending = function () {
    if (fields().length) return !!waiting();
    return /Verify you are human|Checking your Browser|Performing security verification/i.test(text());
  };
  // The box's card: either the check's own frame, or the element that holds its response field (the page draws the card
  // itself, inside a closed shadow root, so the card's rectangle is all there is to go on).
  function card() {
    var f = document.querySelector('iframe[src*="challenges.cloudflare.com"]');
    if (f) { var r = f.getBoundingClientRect(); if (r.width > 40 && r.height > 20) return r; }
    // The response field sits inside the card, sometimes a few wrappers deep: take the first ancestor that is card-sized.
    var e = waiting();
    while (e && e.getBoundingClientRect) {
      var b = e.getBoundingClientRect();
      if (b.width > 250 && b.height > 60 && b.top > 0) return b;
      e = e.parentElement;
    }
    return null;
  }
  function tick() {
    if (!ANSWER || presses >= MAX_PRESSES || !pending()) return;
    if (Date.now() - lastPress < 3000) return;
    var r = card();
    if (!r) { lastRect = null; return; }
    // Only press once the card has stopped moving: a press during the fade-in lands on a box that is not answering yet.
    var same = lastRect && Math.abs(r.left - lastRect.left) < 2 && Math.abs(r.top - lastRect.top) < 2 &&
               Math.abs(r.width - lastRect.width) < 2 && Math.abs(r.height - lastRect.height) < 2;
    lastRect = { left: r.left, top: r.top, width: r.width, height: r.height };
    if (!same) return;
    // Measured on a forced-interactive widget: the box sits about 20 px in from the left, 45 px down from the top of a
    // 320x91 card. A press at the card's left edge would miss, so aim at the box.
    // A 2x2 grid over where the box sits in the card, so a few pixels of drift do not miss it. Measured on a real
    // forced-interactive widget: the box occupies roughly x +12..+32, y +33..+57 of the 320x91 card.
    var pts = [[18, 40], [28, 40], [18, 50], [28, 50]].map(function (o) {
      return { x: r.left + o[0], y: r.top + Math.min(o[1], r.height - 8) };
    });
    lastPress = Date.now();
    presses++;
    try {
      chrome.runtime.sendMessage({ zs: 'zs-clearance', press: true, points: pts }, function (r) {
        try { document.documentElement.dataset.zsClearance = (r && r.ok) ? 'pressed' : 'failed'; } catch (e) {}
      });
    } catch (e) { /* extension reloaded */ }
  }
  if (window.zsClearanceTest) { window.zsClearance = { tick: tick }; }
  tick();   // the card is often already there when this runs
  var n = 0;
  var iv = setInterval(function () { tick(); if (++n >= 40) clearInterval(iv); }, 800);   // the card can take a while
})();
