// ==UserScript==
// @name         Zephyr Series: read Tracker ranks
// @namespace    zephyr-series
// @version      2.6
// @description  For league staff: reads each player's peak ratings (1s, 2s, 3s) from their Rocket League Tracker page, one player at a time with pauses. Manual mode: copy the results into the league site. Automatic mode: asks the league site who is due and sends each result back by itself.
// @match        https://rocketleague.tracker.network/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      127.0.0.1
// @connect      localhost
// @run-at       document-idle
// ==/UserScript==

// What it does, in the same way you would by hand: open a player's Overview page, switch the Playlists section to
// List view, pick each recent season, and read the Rating and Peak Rating of Ranked Duel 1v1, Doubles 2v2 and
// Standard 3v3. It does not call any Tracker API. Pauses between players are on purpose; do not shorten them.
//
// MANUAL MODE: open any Rocket League Tracker profile, paste the player links from the league site into the panel
// (bottom right), press Start, and when it is done press Copy results and paste them into the league site.
//
// AUTOMATIC MODE: the daily scheduled task (tools/run-rank-agent.ps1) opens
//   https://rocketleague.tracker.network/rocket-league#zs-auto
// in its own Chrome. The script then asks the league site (the address and reader token are set once, in the panel)
// who is due, reads them, sends each result straight back, and closes the window. The token is kept in Tampermonkey's
// own storage, never on the Tracker page, and is only ever sent to the league site address you set.

(function () {
  'use strict';

  // The job lives in this site's localStorage so it survives moving from player to player. Its name changed from 'zsRankJob' in
  // Nov 2026: an old copy of this script left in Tampermonkey (still pointed at the PC's old site) used the same name, finished our
  // runs' jobs for us and made them stop half way.
  const KEY = 'zsRankJob2';
  const RANKED = { 'Ranked Duel 1v1': 10, 'Ranked Doubles 2v2': 11, 'Ranked Standard 3v3': 13 };
  const ALL_NAMES = ['Casual', 'Ranked Duel 1v1', 'Ranked Doubles 2v2', 'Ranked Standard 3v3', 'Hoops', 'Rumble', 'Dropshot', 'Snowday', 'Tournament Matches', 'Ranked 4v4 Quads', 'Heatseeker'];
  const SEASON_RE = /^Season \d+ \((\d+)\)$/;
  const MAX_ERRORS_IN_A_ROW = 5;
  const AUTO_LIMIT = 60; // players per automatic run

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (a, b) => a + Math.random() * (b - a);

  // ---------- reading a page ----------
  const num = (s) => Number(String(s).replace(/,/g, ''));

  // Tracker's Playlists table, read cell by cell (its layout from Nov 2026: a real <table>, the header "Playlist/Rank", a share line
  // like "Top 0.1%" under each rating, a Streak column after Matches, and an empty Matches cell in older seasons, which shifted a
  // read of the plain text). Each figure is taken from the column its header names. -> { 10: {rating, peak, tier, games}, ... },
  // {} for a table with no ranked rows, or null when there is no such table on the page (then the plain-text read below is tried).
  // 'empty' for a table with no rows at all (still loading, or nothing played), and false for one it does not understand (a renamed
  // column or ranked playlist): that must never be saved as "no ranked games".
  const LOOKS_RANKED = /duel|doubles|standard|\b[123]v[123]\b/i;
  const HEAD_RE = /^Playlist ?\/ ?Rank$/i;
  const cellText = (c) => String((c && (c.innerText || c.textContent)) || '');
  function readTableDom() {
    const head = [...document.querySelectorAll('main th, main td')].find((e) => HEAD_RE.test(cellText(e).trim()));
    const hr = head && head.closest ? head.closest('tr') : null;
    const table = head && head.closest ? head.closest('table') : null;
    if (!hr || !table) return null;
    const heads = [...hr.children].map((c) => cellText(c).trim().toLowerCase());
    const iR = heads.indexOf('rating'), iP = heads.indexOf('peak rating'), iM = heads.indexOf('matches');
    if (iR < 0) return false;
    const out = {};
    let rows = 0;
    for (const tr of table.querySelectorAll('tr')) {
      if (tr === hr) continue;
      const cells = [...tr.children].map((c) => cellText(c).split('\n').map((s) => s.trim()).filter(Boolean));
      const name = (cells[0] || [])[0];
      if (!name) continue;
      rows++;
      const id = RANKED[name];
      if (!id) { if (!ALL_NAMES.includes(name) && LOOKS_RANKED.test(name)) return false; continue; }
      const figure = (cell) => { const v = (cell || [])[0]; return v && /^[\d,]+$/.test(v) ? num(v) : null; };
      const rating = figure(cells[iR]);
      if (rating === null) { if (/\d/.test((cells[iR] || [])[0] || '')) return false; continue; }
      const peak = iP >= 0 ? figure(cells[iP]) : null;
      const games = iM >= 0 ? figure(cells[iM]) : null;
      const tierLine = (cells[0] || [])[1] || '';
      const m = /^(.*?)\s+Division\s+[IVX]+$/.exec(tierLine);
      out[id] = { rating, peak: peak !== null && peak >= rating ? peak : rating, tier: m ? m[1] : tierLine, ...(games !== null ? { games } : {}) };
    }
    return rows ? out : 'empty';
  }

  // The older layout: the List-view table as plain text -> { 10: {rating, peak, tier}, 11: ..., 13: ... } for the ranked playlists that have a row.
  function parseTable(text) {
    const hm = /Playlist ?\/ ?Rank/i.exec(text);
    const start = hm ? hm.index : -1;
    if (start < 0) return null;
    const rm = /Recent Matches/i.exec(text.slice(start));
    const end = rm ? start + rm.index : -1;
    const lines = text.slice(start, end < 0 ? undefined : end).replace(/\t/g, '\n').split('\n').map((s) => s.trim()).filter(Boolean);
    const out = {};
    for (const [name, id] of Object.entries(RANKED)) {
      const i = lines.indexOf(name);
      if (i < 0) continue;
      let j = i + 1;
      while (j < lines.length && !ALL_NAMES.includes(lines[j])) j++;
      const block = lines.slice(i + 1, j);
      const m = /^(.*?)\s+Division\s+[IVX]+$/.exec(block[0] || '');
      const nums = block.filter((l) => /^[\d,]+$/.test(l)).map(num);
      if (!nums.length) continue;
      const rating = nums[0];
      const peak = nums.slice(1).find((n) => n >= rating && n >= 100) || rating; // Div Up / Div Down / matches are small or below the rating
      // Matches is the last column of the row, and the last number in it: Rating, Div Up and Div Down come before, and Peak Rating can be
      // an empty cell (then there is no number for it), so the position of the peak says nothing. A row with only one number has no figure.
      const games = nums.length > 1 ? nums[nums.length - 1] : null;
      out[id] = { rating, peak, tier: m ? m[1] : (block[0] || ''), ...(games !== null ? { games } : {}) };
    }
    return out;
  }

  const leaves = () => [...document.querySelectorAll('main button, main div, main span, main li, main a')].filter((e) => e.children.length === 0);
  const leafText = (t) => leaves().filter((e) => e.textContent.trim() === t);
  const seasonLeaves = () => leaves().filter((e) => SEASON_RE.test(e.textContent.trim()));
  const mainText = () => (document.querySelector('main') || document.body).innerText;

  async function waitFor(fn, ms, step = 250) {
    const until = Date.now() + ms;
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() > until) return null;
      await sleep(step);
    }
  }

  // Which season the Playlists section shows. Tracker draws the season picker two ways: on a wide window the recent seasons
  // are tabs ("S23 (37)") with the chosen one marked selected and older ones in a menu; on a narrow window it is one menu
  // whose first label is the chosen season.
  // Nov 2026 layout: every season is a button "S24 (38)" (older ones scroll behind "More seasons"); the chosen one is styled primary.
  const SEASON_BTN_RE = /^S\d+ \((\d+)\)$/;
  const seasonButtons = () => [...document.querySelectorAll('main button')].filter((b) => SEASON_BTN_RE.test(String(b.textContent || '').trim()));
  function selectedSeason() {
    const chosen = seasonButtons().find((b) => /\bv3-button--primary\b/.test(String(b.className || '')) || (b.getAttribute && (b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-selected') === 'true')));
    if (chosen) return Number(SEASON_BTN_RE.exec(chosen.textContent.trim())[1]);
    const tab = document.querySelector('.multi-switch__item--selected');
    const m = tab && /\((\d+)\)/.exec(tab.textContent);
    if (m) return Number(m[1]);
    const first = seasonLeaves()[0];
    return first ? Number(SEASON_RE.exec(first.textContent.trim())[1]) : null;
  }

  // Every season number the picker has on the page right now.
  const offeredSeasons = () => [
    ...seasonButtons().map((b) => SEASON_BTN_RE.exec(b.textContent.trim())),
    ...[...document.querySelectorAll('.multi-switch__item, li.dropdown__item')].map((e) => SEASON_RE.exec(e.textContent.trim())),
    ...seasonLeaves().map((e) => SEASON_RE.exec(e.textContent.trim()))
  ].filter(Boolean).map((m) => Number(m[1]));

  // Opens "More seasons" when there is one (older seasons can be behind it).
  async function showMoreSeasons() {
    const more = [...document.querySelectorAll('main button')].find((b) => /^More seasons/i.test(String(b.textContent || '').trim()));
    if (!more) return false;
    more.click();
    await sleep(900);
    return true;
  }

  // Picks a season: its tab if there is one, otherwise through the menu. Returns false if the season is not offered.
  async function chooseSeason(target, expanded) {
    const btn = seasonButtons().find((b) => Number(SEASON_BTN_RE.exec(b.textContent.trim())[1]) === target);
    if (btn) { btn.click(); return true; }
    const tab = [...document.querySelectorAll('.multi-switch__item')].find((e) => new RegExp('^S\\d+ \\(' + target + '\\)$').test(e.textContent.trim()));
    if (tab) { tab.click(); return true; }
    const menu = document.querySelector('.multi-switch .dropdown');
    const toggle = menu || seasonLeaves()[0];
    if (toggle) toggle.click();
    await sleep(700);
    const isTarget = (e) => { const m = SEASON_RE.exec(e.textContent.trim()); return !!m && Number(m[1]) === target; };
    const option = [...document.querySelectorAll('li.dropdown__item')].find(isTarget) || seasonLeaves().find((e, k) => k > 0 && isTarget(e));
    if (!option) return !expanded && (await showMoreSeasons()) ? chooseSeason(target, true) : false;
    option.click();
    return true;
  }

  // Cloudflare's own short "Just a moment..." page. It is NOT a human check: its script runs by itself and lets the page through
  // (usually in a few seconds), so the reader may wait for it instead of stopping the run. It shows up on a normal Chrome when the
  // profile has no fresh clearance cookie yet, which is the first page of every daily run. Waiting for it is not "solving" it.
  const CF_PAGE = /Just a moment|Attention Required|Checking your browser|Performing security verification|Verifying you are human|Enable JavaScript and cookies to continue|review the security of your connection/i;
  const pageText = () => (document.body && document.body.innerText) || '';
  const cfChecking = () => CF_PAGE.test(String(document.title || '') + '\n' + pageText());
  // Waits out that page. A challenge that has stalled does not always retry itself, so after a long wait it reloads once (the job in
  // localStorage carries on: this script starts again on the reloaded page and moves to the next player). true when it is past it.
  async function settleSecurity(ms = 20000) {
    if (!cfChecking()) return true;
    if (await waitFor(() => !cfChecking(), ms)) return true;
    try { location.reload(); } catch { /* not allowed: report below */ }
    return false;
  }

  // Reads one player's page. Returns { ok, season, seasons: { "38": { "11": {rating, peak, tier} } } } or { ok: false, error }.
  // A human check that needs more than the one box (a puzzle) still stops the run: see step(). The one-box case is
  // answered by the separate clearance extension, not from here, so when the words appear the reader gives it a moment
  // before calling the page blocked: the box can be on screen while the press that clears it is still on its way.
  const humanCheck = () => /Human Check|Verify you are human/i.test(pageText());
  async function waitHuman(ms) {
    if (!humanCheck()) return true;
    return !!(await waitFor(() => !humanCheck(), ms));
  }
  // Tracker's own "You've Been Blocked" page (their anti-scraper layer, not Cloudflare's script page): waiting does not clear it.
  const wardenBlock = () => /You've Been Blocked|Blocked Request/i.test(String(document.title || '') + '\n' + pageText());
  const BLOCKED = { ok: false, blocked: true, error: 'Tracker asked for a human check (a CAPTCHA), so the reader stopped.' };
  async function readPlayer(wantSeasons, have = []) {
    if (!(await settleSecurity())) return { ok: false, error: 'Tracker kept showing its security check, so the page could not be read.' };
    if (wardenBlock()) return { ok: false, blocked: true, error: 'Tracker blocked the request (its "You\'ve Been Blocked" page), so the reader stopped.' };
    if (humanCheck() && !(await waitHuman(12000))) return BLOCKED;
    const ready = await waitFor(() => humanCheck() || wardenBlock() || (!cfChecking() && (/Playlists|Playlist ?\/ ?Rank/i.test(mainText()) || /not found|could not find|private/i.test(mainText().slice(0, 600)))), 30000);
    if (humanCheck()) return BLOCKED;
    if (wardenBlock()) return { ok: false, blocked: true, error: 'Tracker blocked the request (its "You\'ve Been Blocked" page), so the reader stopped.' };
    if (!ready && cfChecking()) return { ok: false, error: 'Tracker kept showing its security check, so the page could not be read.' };
    if (!ready) return { ok: false, error: 'The page did not load (Tracker may be showing a check, or blocking).' };
    if (!/Playlists|Playlist ?\/ ?Rank/i.test(mainText())) return { ok: false, error: 'Tracker has no public profile here.' };
    const listShown = () => /Playlist ?\/ ?Rank/i.test(mainText());
    if (!listShown()) {
      // the List button holds an icon too, so it is not always a bare leaf
      const list = leafText('List')[0] || [...document.querySelectorAll('main button')].find((b) => String(b.textContent || '').trim() === 'List');
      if (list) list.click();
      if (!(await waitFor(listShown, 6000))) return { ok: false, error: 'Could not switch to List view.' };
    }
    const current = selectedSeason();
    if (!current) return { ok: false, error: 'Could not find the season menu.' };
    const seasons = {};
    const saved = []; // finished seasons the league site already has: not loaded from Tracker again
    for (let i = 0; i < wantSeasons; i++) {
      const target = current - i;
      if (target < 1) break;
      if (i > 0 && have.includes(target)) { saved.push(target); continue; }
      if (i > 0) {
        await sleep(jitter(1500, 3000)); // the new layout loads each season from Tracker when it is picked: not too fast
        const clicked = await chooseSeason(target);
        if (!clicked) {
          // An older season is offered, so this one was simply not played. Otherwise we cannot tell it apart from a list that
          // did not show everything, and an empty season would wrongly lower a player's peak: the read fails.
          if (offeredSeasons().some((n) => n < target)) { seasons[target] = {}; continue; }
          return { ok: false, error: `Tracker does not offer season ${target}.` };
        }
        const shown = await waitFor(() => humanCheck() || (!cfChecking() && selectedSeason() === target), 8000);
        if (humanCheck() && !(await waitHuman(12000))) return BLOCKED;
        if (cfChecking()) { await settleSecurity(); return { ok: false, error: `The page was showing Tracker's security check at season ${target}; the next run tries again.` }; }
        if (!shown) return { ok: false, error: `Could not switch to season ${target}.` };
        await sleep(1800); // let the table redraw
      }
      const readNow = () => { const d = readTableDom(); return d === null ? parseTable(mainText()) : d === 'empty' ? false : d; };
      let table = await waitFor(() => humanCheck() || (!cfChecking() && readNow()), 10000);
      if (humanCheck() && !(await waitHuman(12000))) return BLOCKED;
      if (cfChecking()) { await settleSecurity(); return { ok: false, error: `The page was showing Tracker's security check at season ${target}; the next run tries again.` }; }
      if (!table && readTableDom() === 'empty') table = {}; // still no rows after the whole wait: nothing was played
      // a table that never came is an error, never "no ranked games that season" (that would wrongly lower a player's peak)
      if (!table) return { ok: false, error: `The season ${target} table did not load, or Tracker changed its layout.` };
      seasons[target] = table;
    }
    return { ok: true, season: current, seasons, saved };
  }

  // ---------- links ----------
  function profileOf(url) {
    const m = /\/profile\/([a-z]+)\/([^/?#]+)/i.exec(String(url));
    if (!m) return null;
    let name;
    try { name = decodeURIComponent(m[2]); } catch { return null; }
    return { platform: m[1].toLowerCase(), name: name.toLowerCase() };
  }
  const sameProfile = (a, b) => { const x = profileOf(a); const y = profileOf(b); return !!x && !!y && x.platform === y.platform && x.name === y.name; };
  const parseLinks = (text) => [...new Set(String(text).split(/\s+/).filter((l) => /^https:\/\/rocketleague\.tracker\.network\/rocket-league\/profile\/[a-z]+\/[^/?#\s]+/i.test(l)))];

  if (window.zsRankTest) { window.zsRank = { parseTable, readPlayer, profileOf, sameProfile, parseLinks, cfChecking, settleSecurity }; return; }

  // The script is allowed on the whole Tracker site (so Chrome's page matching can never be the reason it does not run),
  // but only shows its panel on a player's page, or on the page the daily run opens (its address ends in #zs-auto).
  if (!/\/rocket-league\/profile\//.test(location.pathname) && !/zs-auto/.test(location.hash)) return;

  // ---------- the league site (automatic mode) ----------
  const hasGM = typeof GM_getValue === 'function' && typeof GM_xmlhttpRequest === 'function';
  const getCfg = () => ({ site: String((hasGM && GM_getValue('site', 'http://127.0.0.1:3000')) || 'http://127.0.0.1:3000').replace(/\/+$/, ''), token: String((hasGM && GM_getValue('token', '')) || '') });
  const setCfg = (site, token) => { if (hasGM) { GM_setValue('site', site); GM_setValue('token', token); } };

  // A call to the league site with the reader token. Resolves { ok, status, json } and never throws.
  function api(method, path, body) {
    const cfg = getCfg();
    return new Promise((resolve) => {
      if (!hasGM) { resolve({ ok: false, status: 0, error: 'Tampermonkey did not allow talking to the league site (check the script’s permissions).' }); return; }
      if (!cfg.token) { resolve({ ok: false, status: 0, error: 'No reader token is saved here yet. Open "Automatic mode setup" below, paste the token (the RANK_AGENT_TOKEN line in the site\'s .env file), press Save, then Test connection.' }); return; }
      GM_xmlhttpRequest({
        method,
        url: cfg.site + path,
        headers: { Authorization: 'Bearer ' + cfg.token, 'Content-Type': 'application/json' },
        data: body ? JSON.stringify(body) : undefined,
        timeout: 30000,
        onload: (r) => { let json = null; try { json = JSON.parse(r.responseText); } catch { /* not JSON */ } resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, json }); },
        onerror: () => resolve({ ok: false, status: 0, error: 'Could not reach the league site at ' + cfg.site + '. Is it running?' }),
        ontimeout: () => resolve({ ok: false, status: 0, error: 'The league site took too long to answer.' })
      });
    });
  }
  const apiError = (r) => (r.status === 401 ? 'The league site did not accept the reader token.' : r.status === 404 ? 'The league site has the automatic reader switched off (no RANK_AGENT_TOKEN in its .env).' : r.error || (r.json && r.json.error) || 'The league site answered with an error (' + r.status + ').');

  // ---------- the job ----------
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
  const save = (job) => { try { localStorage.setItem(KEY, JSON.stringify(job)); } catch { /* storage full or blocked */ } };

  const resultsFile = (job) => JSON.stringify({ v: 1, players: job.queue.filter((l) => job.results[l]).map((l) => { const r = job.results[l]; return { link: l, ok: r.ok, season: r.season, seasons: r.seasons, saved: r.saved, error: r.error, blocked: r.blocked }; }) });

  // ---------- the panel ----------
  const el = (tag, props = {}, kids = []) => { const e = Object.assign(document.createElement(tag), props); for (const k of kids) e.append(k); return e; };
  const panel = el('div');
  Object.assign(panel.style, { position: 'fixed', right: '12px', bottom: '12px', zIndex: 2147483647, width: '340px', background: '#0b1a2b', color: '#fff', border: '2px solid #87edea', padding: '12px', font: '13px/1.4 system-ui, sans-serif', boxShadow: '0 4px 20px #000a' });
  const title = el('div', { textContent: 'Zephyr Series: rank reader' });
  title.style.cssText = 'font-weight:700;margin-bottom:6px';
  const status = el('div', { textContent: '' });
  status.style.cssText = 'margin:6px 0;white-space:pre-wrap';
  const links = el('textarea', { placeholder: 'Manual mode: paste the player links from the league site here', rows: 4 });
  links.style.cssText = 'width:100%;box-sizing:border-box;font-size:12px';
  const seasonsIn = el('input', { type: 'number', min: 1, max: 12, value: 8 }); // the league's window grows during a split: read well past it
  seasonsIn.style.cssText = 'width:48px';
  const seasonsRow = el('div', {}, [el('span', { textContent: 'Seasons to read: ' }), seasonsIn]);
  seasonsRow.style.margin = '6px 0';
  const out = el('textarea', { readOnly: true, rows: 3 });
  out.style.cssText = 'width:100%;box-sizing:border-box;font-size:11px;display:none';
  const btn = (label, fn) => { const b = el('button', { textContent: label, type: 'button' }); b.style.cssText = 'margin:4px 6px 0 0;padding:4px 10px;cursor:pointer'; b.addEventListener('click', fn); return b; };
  const bStart = btn('Start', start);
  const bStop = btn('Stop', () => { const j = load(); if (j) { j.running = false; j.note = 'Stopped.'; save(j); } render(); });
  const bCopy = btn('Copy results', copyResults);
  const bClear = btn('Clear', () => { localStorage.removeItem(KEY); render(); });
  // one-time setup for automatic mode
  const siteIn = el('input', { type: 'text', value: getCfg().site });
  siteIn.style.cssText = 'width:100%;box-sizing:border-box;margin:2px 0 6px';
  const tokenIn = el('input', { type: 'password', placeholder: getCfg().token ? 'Token saved (type to replace)' : 'Paste the reader token', autocomplete: 'off' });
  tokenIn.style.cssText = 'width:100%;box-sizing:border-box;margin:2px 0 6px';
  const setupMsg = el('div');
  setupMsg.style.cssText = 'margin-top:6px;font-size:12px;white-space:pre-wrap';
  const bSave = btn('Save', () => {
    const site = siteIn.value.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/i.test(site)) { setupMsg.textContent = 'The site address should look like http://127.0.0.1:3000'; return; }
    setCfg(site, tokenIn.value.trim() || getCfg().token);
    tokenIn.value = ''; tokenIn.placeholder = 'Token saved (type to replace)';
    setupMsg.textContent = 'Saved.';
    // on the page the daily run opens: carry on straight away, so there is nothing to reload
    const job = load();
    if (/zs-auto/.test(location.hash) && getCfg().token && !(job && job.running)) { setupMsg.textContent = 'Saved. Starting the run…'; startAuto(); }
  });
  const bTest = btn('Test connection', async () => {
    setupMsg.textContent = 'Testing…';
    const r = await api('GET', '/api/rank-agent/ping');
    setupMsg.textContent = r.ok ? 'Connected. The league site accepted the token.' : apiError(r);
  });
  const setup = el('details', {}, [
    el('summary', { textContent: 'Automatic mode setup' }),
    el('div', { textContent: 'League site address' }), siteIn,
    el('div', { textContent: 'Reader token' }), tokenIn,
    bSave, bTest, setupMsg
  ]);
  setup.style.margin = '8px 0 0';
  setup.open = !getCfg().token; // no token saved yet: show the setup fields straight away
  panel.append(title, status, links, seasonsRow, out, bStart, bStop, bCopy, bClear, setup);

  function render() {
    const job = load();
    const done = job ? Object.keys(job.results).length : 0;
    const running = !!(job && job.running);
    links.style.display = seasonsRow.style.display = bStart.style.display = setup.style.display = running ? 'none' : '';
    bStop.style.display = running ? '' : 'none';
    bCopy.style.display = bClear.style.display = job && done ? '' : 'none';
    out.style.display = job && done && !running && !job.auto ? '' : 'none';
    if (!job) status.textContent = 'Ready. Paste the links and press Start (manual mode), or let the daily scheduled run use this page. Keep this tab open until it is done.';
    else if (running) status.textContent = `${job.auto ? 'Automatic run: reading' : 'Reading'} ${Math.min(job.idx + 1, job.queue.length)} of ${job.queue.length}…\nKeep this tab open. About 20 seconds per player.`;
    else status.textContent = `${job.note || (job.idx >= job.queue.length ? 'Done.' : 'Paused.')} ${done} of ${job.queue.length} read.${job.errors ? ` ${job.errors} could not be read.` : ''}${job.auto ? '' : '\nPress Copy results, then paste them into the league site.'}`;
    if (job && done && !running && !job.auto) out.value = resultsFile(job);
  }

  async function copyResults() {
    const job = load();
    if (!job) return;
    const text = resultsFile(job);
    out.value = text; out.style.display = '';
    try { await navigator.clipboard.writeText(text); status.textContent = `Copied ${Object.keys(job.results).length} players. Paste them into the league site.`; } catch { out.select(); status.textContent = 'Select all in the box below and copy it yourself (Ctrl+C).'; }
  }

  function start() {
    const queue = parseLinks(links.value);
    if (!queue.length) { status.textContent = 'No Tracker links found. Paste the list from the league site.'; return; }
    const n = Math.max(1, Math.min(12, Math.trunc(Number(seasonsIn.value)) || 8));
    save({ queue, results: {}, idx: 0, running: true, seasons: n, errors: 0, streak: 0, startedAt: Date.now(), auto: false });
    step();
  }

  // "Season Ends 23d 15h" on Tracker's home page -> the seconds left, or 0 if there is no such box on this page.
  function readSeasonCountdown() {
    const m = /Season\s+Ends\s*[\r\n ]+((?:\d+\s*[dhms]\s*){1,4})/i.exec((document.body && document.body.innerText) || '');
    if (!m) return 0;
    let secs = 0;
    for (const part of m[1].matchAll(/(\d+)\s*([dhms])/gi)) secs += Number(part[1]) * { d: 86400, h: 3600, m: 60, s: 1 }[part[2].toLowerCase()];
    return secs;
  }

  // Automatic mode: ask the league site who is due, then work through them.
  async function startAuto() {
    // The #zs-auto page only loads when a run begins (the script moves between players with no #zs-auto in the address), so
    // anything left over from an earlier run, for example one whose window was closed half way, is dead: start afresh.
    status.textContent = 'Automatic run: waiting for Tracker…';
    // A fresh daily run usually meets Cloudflare's "Just a moment..." page on its first load: wait it out (never click it).
    await settleSecurity();
    status.textContent = 'Automatic run: asking the league site who is due…';
    // Tracker's home page says when the season ends ("Season Ends 23d 15h"). The league site uses it to keep its table of Rocket League
    // season dates right. The box fills in a moment after the page loads; if it never shows, the run goes ahead without it.
    const secs = (await waitFor(() => readSeasonCountdown(), 10000)) || 0;
    const r = await api('GET', '/api/rank-agent/job?limit=' + AUTO_LIMIT + (secs ? '&seasonEnds=' + secs : ''));
    if (!r.ok || !r.json || !Array.isArray(r.json.players)) { status.textContent = 'Automatic run could not start: ' + apiError(r); return; }
    if (r.json.players.length === 0) { save({ queue: [], results: {}, idx: 0, running: false, seasons: 3, errors: 0, streak: 0, startedAt: Date.now(), auto: true, paused: r.json.paused === true, note: r.json.paused ? 'Waiting a while after a human check. Nothing was read.' : 'Nothing is due.' }); render(); await reportDone(load()); setTimeout(closeWindow, 4000); return; }
    save({ queue: r.json.players, have: r.json.have || {}, results: {}, idx: 0, running: true, seasons: Number(r.json.seasons) || 5, errors: 0, streak: 0, startedAt: Date.now(), auto: true });
    step();
  }

  function closeWindow() { try { window.close(); } catch { /* not allowed: leave the panel showing */ } }

  // Send one player's result to the league site. Returns true if it was accepted.
  async function sendResult(link, res) {
    const r = await api('POST', '/api/rank-agent/results', { v: 1, players: [{ link, ok: res.ok, season: res.season, seasons: res.seasons, saved: res.saved, error: res.error, blocked: res.blocked }] });
    return r;
  }

  // Do the current player, or move to their page first.
  async function step() {
    let job = load();
    if (!job || !job.running) { render(); return; }
    if (job.idx >= job.queue.length) { await finish(job); return; }
    const want = job.queue[job.idx];
    if (!sameProfile(location.href, want)) { render(); await sleep(800); location.replace(want); return; }
    render();
    let res;
    try { res = await readPlayer(job.seasons, (job.have && job.have[want]) || []); } catch (err) { res = { ok: false, error: 'Unexpected problem reading the page.' }; }
    job = load();
    if (!job || !job.running) { render(); return; } // stopped meanwhile
    if (job.auto) {
      const sent = await sendResult(want, res);
      if (sent.status === 401 || sent.status === 404) { job.running = false; job.note = 'Stopped: ' + apiError(sent); save(job); render(); return; }
      res.unsent = !sent.ok;
    }
    job.results[want] = res;
    job.errors = (job.errors || 0) + (res.ok ? 0 : 1);
    job.streak = res.ok ? 0 : (job.streak || 0) + 1;
    job.idx++;
    if (res.blocked) { job.running = false; job.note = 'Stopped: Tracker asked for a human check (a CAPTCHA). The reader does not answer those; the next run tries again.'; save(job); render(); if (job.auto) { await reportDone(job); setTimeout(closeWindow, 5000); } return; }
    if (job.streak >= MAX_ERRORS_IN_A_ROW) { job.running = false; job.note = 'Stopped: several players in a row could not be read. Tracker may be blocking; try again later.'; save(job); render(); if (job.auto) { await reportDone(job); setTimeout(closeWindow, 5000); } return; }
    if (job.idx >= job.queue.length) { save(job); await finish(job); return; }
    save(job);
    render();
    await sleep(jitter(3000, 6000)); // a pause between players, on purpose
    location.replace(job.queue[job.idx]);
  }

  async function finish(job) {
    if (job.auto) {
      for (const l of job.queue) { // one more try for anything the league site did not take the first time
        const r = job.results[l];
        if (r && r.unsent) { const sent = await sendResult(l, r); if (sent.ok) delete r.unsent; }
      }
      const left = Object.values(job.results).filter((r) => r.unsent).length;
      job.note = left ? `Finished, but ${left} result${left === 1 ? ' was' : 's were'} not accepted by the league site.` : 'Done.';
    } else job.note = 'Done.';
    job.running = false;
    save(job);
    render();
    if (job.auto) { await reportDone(job); setTimeout(closeWindow, 5000); }
  }

  // Tell the league site the run is over (the launcher waits for this before closing the reader's Chrome).
  async function reportDone(job) {
    if (!job || !job.auto) return;
    const read = Object.values(job.results).filter((r) => r.ok).length;
    await api('POST', '/api/rank-agent/done', { read, failed: job.errors || 0, note: job.note || '', paused: job.paused === true });
  }

  document.body.append(panel);
  render();
  if (/zs-auto/.test(location.hash)) startAuto(); else step();
})();
