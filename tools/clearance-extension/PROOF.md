# Proof

Measured, not assumed. Everything below was run on 2026-12-16 with Playwright's Chromium 160 (headless), against
`https://demo.turnstile.workers.dev`, with a widget rendered explicitly using Cloudflare's *always interactive* test key
`3x00000000000000000000FF`. That key never passes on its own, so a token means something pressed the box.

`proof.py` reproduces it. No mouse is used in the run: the page is left alone and only the extension can act.

| run | what was done | Turnstile `getResponse()` |
| --- | --- | --- |
| control | widget rendered, nothing else | **empty** after 15 s |
| helper loaded | same page, no mouse | **token, 21 chars** (screenshot: `proof.png`, the card shows its green tick) |

The result also holds with the demo page's own widget present (it is already answered; the helper ignores it and presses
the waiting one).

## Why it works

1. **That widget is a gate, not a puzzle.** The interactive variant passes only after a press on its box; the control run
   proves it will not do so by itself. Cloudflare's script does all the verifying — nothing here answers anything.
2. **The box is inside a closed shadow root.** The card is an ordinary element in the page (its response field,
   `input[name="cf-turnstile-response"]`, is reachable), but the box itself is not in the light DOM, so
   `querySelector`/`elementFromPoint` cannot see it and `host.click()` does not reach into it.
3. **So the press is sent as input, not as a DOM click.** The content script measures the card's rectangle from the
   response field's ancestors and asks the background script for a real press at a point inside it. `chrome.debugger`'s
   `Input.dispatchMouseEvent` goes through the browser's own hit-testing — the same path a hand on the mouse takes — so it
   lands inside the shadow root. This is the part that a plain `el.click()` cannot do.
4. **The aim is a small grid, not a pixel.** The box sits about 12–32 px from the card's left edge and 33–57 px down; the
   card also drifts while it fades in, and the helper waits until its rectangle is steady. Four presses (a 2×2 grid over
   the box) are sent in one debugger session, so a few pixels of drift still land.

## What it costs

- One permission: `debugger`. It is attached for the length of one press and detached again; Chrome may show its usual
  debugging notice for that moment.
- Works on `rocketleague.tracker.network` only. It does not know the league site, the reader, or the token.
- `ANSWER = false` at the top of `press.js` makes it hands-off again.
