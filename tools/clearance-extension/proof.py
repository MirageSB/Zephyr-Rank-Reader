"""Reproduce the proof for the clearance helper.

Loads the extension into Chromium, renders a Turnstile widget with the "always interactive" test key
(3x00000000000000000000FF, which never passes by itself), and reports whether Turnstile's own getResponse() turns into a
token. No mouse is used: anything that happens is the extension's doing.

    python3 proof.py [path-to-extension] [screenshot.png]

Needs: pip install playwright && python3 -m playwright install chromium
"""
import json, shutil, sys
from playwright.sync_api import sync_playwright

EXT = sys.argv[1] if len(sys.argv) > 1 else "."
SHOT = sys.argv[2] if len(sys.argv) > 2 else "proof.png"
PROFILE = ".proof-profile"

args = ["--no-sandbox"]
if EXT != "-":
    args += [f"--disable-extensions-except={EXT}", f"--load-extension={EXT}"]
shutil.rmtree(PROFILE, ignore_errors=True)

with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(PROFILE, headless=True, channel="chromium", args=args,
                                               viewport={"width": 1200, "height": 800})
    page = ctx.pages[0] if ctx.pages else ctx.new_page()
    page.goto("https://demo.turnstile.workers.dev", wait_until="domcontentloaded")
    page.wait_for_timeout(1200)
    page.evaluate("""() => {
        const d = document.createElement('div');
        d.id = 'zs-test';
        d.style.cssText = 'margin:20px;padding:10px;background:#fff';
        document.body.appendChild(d);
        window.__zsId = window.turnstile.render('#zs-test', { sitekey: '3x00000000000000000000FF' });
    }""")
    state = {"token": 0}
    for _ in range(15):
        page.wait_for_timeout(1000)
        state = page.evaluate("() => ({ token: (window.turnstile.getResponse(window.__zsId) || '').length })")
        if state["token"]:
            break
    page.screenshot(path=SHOT, scale="css")
    print(json.dumps({"extension": EXT, "token_len": state["token"]}))
    ctx.close()
