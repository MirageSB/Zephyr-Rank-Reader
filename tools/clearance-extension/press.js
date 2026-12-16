// Runs on Tracker pages. It finds the check's card, picks a path a hand could have taken, and asks the background to
// follow it and press once. It never reads the check's answer and never fills anything in: the press only opens the box,
// Cloudflare does the rest.
(function () {
  'use strict';
  var ANSWER = true;        // false: leave the box alone, and a run reports the check like any other
  var MAX_PRESSES = 3;      // each press is a different path to a different point; a few tries cover a card that moved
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

  // The box's card: either the check's own frame, or an ancestor of its response field that is card-sized.
  function card() {
    var f = document.querySelector('iframe[src*="challenges.cloudflare.com"]');
    if (f) { var r = f.getBoundingClientRect(); if (r.width > 40 && r.height > 20) return r; }
    var e = waiting();
    while (e && e.getBoundingClientRect) {
      var b = e.getBoundingClientRect();
      if (b.width > 250 && b.height > 60 && b.top > 0) return b;
      e = e.parentElement;
    }
    return null;
  }

  // A path from somewhere outside the card to a random point inside the box, curved by an ease and roughened with a little
  // jitter. Both ends move every time, so two presses never look the same.
  function path(r) {
    var endX = r.left + 12 + Math.random() * 20;                 // inside the box: x +12..+32 of the card
    var endY = r.top + 33 + Math.random() * 24;                  // inside the box: y +33..+57
    var startX = r.left - 30 - Math.random() * 90;
    var startY = r.top - 20 + Math.random() * (r.height + 40);
    var steps = 4 + Math.floor(Math.random() * 5);
    var pts = [];
    for (var i = 1; i <= steps; i++) {
      var t = i / steps, ease = t * t * (3 - 2 * t);
      var settle = 1 - ease;                                     // jitter falls away near the box
      pts.push({
        x: startX + (endX - startX) * ease + (Math.random() - 0.5) * 8 * settle,
        y: startY + (endY - startY) * ease + (Math.random() - 0.5) * 8 * settle
      });
    }
    return pts;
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
    var pts = path(r);
    lastPress = Date.now();
    presses++;
    try {
      chrome.runtime.sendMessage({ zs: 'zs-clearance', press: true, points: pts }, function (res) {
        try { document.documentElement.dataset.zsClearance = (res && res.ok) ? 'pressed' : 'failed'; } catch (e) {}
      });
    } catch (e) { /* extension reloaded */ }
  }

  if (window.zsClearanceTest) { window.zsClearance = { tick: tick }; }
  tick();   // the card is often already there when this runs
  var n = 0;
  var iv = setInterval(function () { tick(); if (++n >= 40) clearInterval(iv); }, 800);   // the card can take a while
})();
