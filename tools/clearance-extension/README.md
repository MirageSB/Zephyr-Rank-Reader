# Zephyr Series: clearance helper

A standalone Chrome extension. One job: when Tracker puts up its one-box "Verify you are human" check, press that box, so
an unattended rank run is not stopped by it. It does not know about the league site, the reader script, the token or the
reader's API — nothing else has to change for it to work, and removing it leaves everything else exactly as it was.

## Install (once, on the reader's own Chrome)

1. Open the reader's Chrome profile (the one the rank agent uses: `%LOCALAPPDATA%\ZephyrRankAgent`).
2. `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → choose this folder (`tools/clearance-extension`).

Chrome keeps it in that profile, so this is a one-time step. It is its own extension, separate from the rank reader's.
To stop it working, remove it there or set `ANSWER = false` at the top of `press.js`.

## What it does

- One content script on `https://rocketleague.tracker.network/*`, one permission (`debugger`), no storage, no host access.
- Looks for a waiting check (`input[name="cf-turnstile-response"]` with no value, or the card's own words), waits until its
  card is steady, then asks the background to follow a freshly built path to a random point inside the box and press there.
  The box hides in a closed shadow root, where the page cannot click it, so the press has to be sent as real input.
- At most three presses, spaced out, each by a different route; nothing happens when the check is already answered or a
  page shows no check.

No puzzle is solved and no answer is invented: Cloudflare's own script still verifies. This only supplies the press.

## Proof

`PROOF.md` — measured runs, why it works, and what it costs. `proof.py` reproduces it:

```
python3 proof.py . proof.png
```

## Files

| file | what it is |
| --- | --- |
| `manifest.json` | MV3, one content script, `debugger` permission, background worker |
| `press.js` | finds the check on the page and measures its card |
| `background.js` | attaches the debugger for one press, detaches again |
| `proof.py`, `PROOF.md`, `proof.png` | the evidence |
