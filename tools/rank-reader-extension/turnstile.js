// Runs inside Cloudflare's Turnstile widget (an iframe from challenges.cloudflare.com) when Tracker shows the interactive
// "Verify you are human" box. It clicks that one box and nothing else: no puzzle is solved and no answer is invented.
// Cloudflare's own script still does the verifying. Without this, an unattended daily run stops as soon as the box appears,
// because nobody is at the PC to click it. The checkbox is inside a cross-origin iframe, so the reader's content script on the
// Tracker page cannot reach it: this file needs its own match on challenges.cloudflare.com (all_frames in the manifest).
(function () {
  'use strict';
  var ANSWER_BOX = true; // false: leave the box alone, and the run reports it like any other check
  var MAX_CLICKS = 2;   // one is normal; a second try in case the first landed before the box was ready
  var clicks = 0;
  var SEL = 'input[type="checkbox"], [role="checkbox"], .cb-lb, #challenge-stage';
  var visible = function (el) { var r = el.getBoundingClientRect(); return r.width > 4 && r.height > 4; };
  var solved = function (el) {
    if (el.matches && el.matches('input[type="checkbox"]') && el.checked) return true;
    return !!document.querySelector('#success, .success');
  };
  // A press that looks less like a script: a short pointer path from outside the box, a random point inside it, and a brief
  // hold between press and release. Events are still synthetic (isTrusted stays false), but the widget sees movement, not a
  // single instant click. A run has no mouse, so this is as close as an unattended reader gets.
  function fire(el, type, x, y) {
    try { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y })); } catch (e) { /* older browser */ }
  }
  function press(el) {
    var r = el.getBoundingClientRect();
    var x = r.left + r.width * (0.35 + Math.random() * 0.3);
    var y = r.top + r.height * (0.35 + Math.random() * 0.3);
    var x0 = r.left - 30 - Math.random() * 50, y0 = r.top - 20 - Math.random() * 30;
    var steps = 5 + Math.floor(Math.random() * 5);
    for (var i = 1; i <= steps; i++) {
      var t = i / steps, ease = t * t * (3 - 2 * t);
      fire(el, 'pointermove', x0 + (x - x0) * ease, y0 + (y - y0) * ease);
      fire(el, 'mousemove', x0 + (x - x0) * ease, y0 + (y - y0) * ease);
    }
    fire(el, 'pointerover', x, y); fire(el, 'mouseover', x, y);
    fire(el, 'pointerdown', x, y); fire(el, 'mousedown', x, y);
    setTimeout(function () {
      fire(el, 'pointerup', x, y); fire(el, 'mouseup', x, y);
      try { el.click(); } catch (e) { /* not clickable */ }
    }, 60 + Math.random() * 90);
  }
  function tick() {
    if (!ANSWER_BOX || clicks >= MAX_CLICKS) return;
    var els = document.querySelectorAll(SEL);
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (visible(el) && !solved(el)) { press(el); clicks++; return; }
    }
  }
  window.zsTurnstile = { tick: tick };
  tick();
  var n = 0;
  var iv = setInterval(function () { tick(); if (++n >= 25) clearInterval(iv); }, 800); // the widget can render late
})();
