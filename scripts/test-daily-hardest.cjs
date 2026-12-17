'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const harness = fs.readFileSync(path.join(root, 'test-app.cjs'), 'utf8').split('(async()=>{')[0];

const tests = `
(async()=>{
 await settle();
 // 1. Always start in daily mode by default, even when query params or prior state exist.
 assert.equal(run('mode'), 'daily');
 assert(el('hardestMode').hidden, 'hardest button stays hidden before daily-hardest.json loads');

 const today = run('jstDate()');
 const yesterday = run('yesterdayDate()');
 const yesterdayOrder = run('dailyOrder(yesterdayDate()).map(i => puzzles[i].id)');
 const pickedId = yesterdayOrder[2]; // Round 3
 const oldDate = '2000-01-01';

 // Stale day-before-yesterday data must NOT enable hardestMode.
 run('dailyHardestData = ' + JSON.stringify({
   latestDate: oldDate,
   days: { [oldDate]: { available: true, date: oldDate, round: 1, puzzleId: data[0].id, medianMs: 9999, image: 'assets/daily-hardest/' + oldDate + '.png' } }
 }) + '; render()');
 assert(el('hardestMode').hidden, 'stale date must not show hardestMode');
 assert.equal(run('shareUrl()'), context.location.origin + context.location.pathname);

 // Valid yesterday entry enables hardestMode and ?card= shareUrl.
 run('dailyHardestData = ' + JSON.stringify({
   latestDate: yesterday,
   days: { [yesterday]: { available: true, date: yesterday, round: 3, puzzleId: pickedId, players: 4, medianMs: 16866, image: 'assets/daily-hardest/' + yesterday + '.png' } }
 }) + '; render()');
 assert(!el('hardestMode').hidden);
 assert.equal(run('shareUrl()'), context.location.origin + context.location.pathname + '?card=' + yesterday);

 // Subpath preservation for shareUrl.
 const prevPath = context.location.pathname;
 context.location.pathname = '/games/suberi/';
 assert.equal(run('shareUrl()'), context.location.origin + '/games/suberi/?card=' + yesterday);
 context.location.pathname = prevPath;

 // Switching to hardest mode plays exactly that single puzzle without polluting daily results or streak.
 run("$('closeHelp').onclick()");
 const stripUpdatedAt = raw => JSON.stringify(JSON.parse(raw), (k, v) => k === 'updatedAt' ? undefined : v);
 const prevStorageMode = storage.get('suberi-mode');
 const prevBest = run('best');

 run("$('hardestMode').onclick(); startRound()");
 const dailyAfterSwitch = storage.get('suberi-daily-results-v1');
 assert.equal(run('mode'), 'hardest');
 assert.equal(run('puzzle.id'), pickedId);
 assert.equal(el('hardestMode').attrs['aria-pressed'], true);
 assert(el('roundSlots').hidden);
 assert(!el('hardestInfo').hidden);
 assert(el('hardestInfo').textContent.includes('問3'));
 assert(el('hardestInfo').textContent.includes('16.9秒'));
 assert.equal(storage.get('suberi-mode'), prevStorageMode, 'hardest mode must not overwrite default mode persistence');

 // Solve hardest puzzle: win sound/line/confetti, like enabled, next hidden, daily CTA visible.
 now += 4200;
 await solve();
 assert(run('finished && attemptCounted'));
 assert(!run('challengeDone'));
 assert.equal(run('best'), prevBest);
 assert.equal(stripUpdatedAt(storage.get('suberi-daily-results-v1')), stripUpdatedAt(dailyAfterSwitch));
 assert.equal(storage.get('suberi-daily-results-v1'), dailyAfterSwitch, 'hardest solve must not touch daily storage');
 assert(el('next').hidden);
 assert(!el('hardestDailyButton').hidden);
 assert(!el('like').hidden);
 assert(el('hint').hidden);
 assert(el('status').textContent.includes('前日の難問クリア'));

 // Like works in hardest mode and labels properly.
 run("$('like').onclick()");
 assert.equal(run('readFavorites().length'), 1);
 assert.equal(run('readFavorites()[0].label'), yesterday + ' · 問3');
 storage.delete('suberi-favorites-v1');

 // Clicking "今日のデイリーに挑戦する" returns cleanly to daily mode without dialog.
 run("$('hardestDailyButton').onclick()");
 assert(!el('modeDialog').open);
 assert.equal(run('mode'), 'daily');
 assert(!el('roundSlots').hidden);
 assert(el('hardestInfo').hidden);
 assert(el('hardestDailyButton').hidden);
 assert.equal(el('startRound').textContent, '１戦目：スタート');

 // Functions OGP rewrite test + live D1 fallback + dynamic PNG check.
 const fn = await import(require('url').pathToFileURL(path.join(root, 'functions/index.js')).href);
 const apiHardest = await import(require('url').pathToFileURL(path.join(root, 'functions/api/daily-hardest.js')).href);
 const apiCardPng = await import(require('url').pathToFileURL(path.join(root, 'functions/api/daily-hardest-card.png.js')).href);
 const baseHtml = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
 const puzzlesJsonText = fs.readFileSync(path.join(root, 'dist/puzzles-v2.json'), 'utf8');
 const tplBin = fs.readFileSync(path.join(root, 'dist/assets/hardest-template.bin'));
 const packJson = fs.readFileSync(path.join(root, 'dist/assets/hardest-pack.json'), 'utf8');
 const metaJson = JSON.stringify({
   latestDate: yesterday,
   days: {
     [yesterday]: { available: true, date: yesterday, round: 3, puzzleId: pickedId, medianMs: 16866, image: 'assets/daily-hardest/' + yesterday + '.png' },
     '2026-12-13': { available: true, date: '2026-12-13', round: 3, puzzleId: 396, medianMs: 16866, image: 'assets/daily-hardest/2026-12-13.png' }
   }
 });
 const existingImages = new Set(['/assets/daily-hardest/' + yesterday + '.png', '/assets/daily-hardest/2026-12-13.png']);
 const makeAssets = (metaOverride = metaJson) => ({
   async fetch(input, init) {
     const u = new URL(input instanceof URL ? input.href : typeof input === 'string' ? input : input.url);
     if (u.pathname === '/') return new Response(baseHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
     if (u.pathname === '/daily-hardest.json') return new Response(metaOverride, { status: 200, headers: { 'Content-Type': 'application/json' } });
     if (u.pathname === '/puzzles-v2.json') return new Response(puzzlesJsonText, { status: 200, headers: { 'Content-Type': 'application/json' } });
     if (u.pathname === '/assets/hardest-template.bin') return new Response(tplBin, { status: 200 });
     if (u.pathname === '/assets/hardest-pack.json') return new Response(packJson, { status: 200, headers: { 'Content-Type': 'application/json' } });
     if (existingImages.has(u.pathname)) return new Response(init?.method === 'HEAD' ? null : new Uint8Array([1, 2]), { status: 200 });
     return new Response('Not found', { status: 404 });
   }
 });
 const mockAssets = makeAssets();

 const resRoot = await fn.onRequest({ request: new Request('https://suberi-santedume.pages.dev/'), env: { ASSETS: mockAssets } });
 const htmlRoot = await resRoot.text();
 assert(htmlRoot.includes('assets/social-card.png'), 'bare root URL must keep static social card so X never caches stale day');

 const resCard = await fn.onRequest({ request: new Request('https://suberi-santedume.pages.dev/?card=2026-12-13'), env: { ASSETS: mockAssets } });
 const htmlCard = await resCard.text();
 assert(htmlCard.includes('property="og:image" content="https://suberi-santedume.pages.dev/assets/daily-hardest/2026-12-13.png"'));
 assert(htmlCard.includes('name="twitter:image" content="https://suberi-santedume.pages.dev/assets/daily-hardest/2026-12-13.png"'));
 assert(htmlCard.includes('property="og:url" content="https://suberi-santedume.pages.dev/?card=2026-12-13"'));
 assert(htmlCard.includes('前日12月13日の難問'));
 assert.equal(resCard.headers.get('Cache-Control'), 'no-store');

 const resMissing = await fn.onRequest({ request: new Request('https://suberi-santedume.pages.dev/?card=1999-01-01'), env: { ASSETS: mockAssets } });
 const htmlMissing = await resMissing.text();
 assert(htmlMissing.includes('assets/social-card.png'), 'missing card date must fall back to default social card');

 // Mock D1 fallback when static daily-hardest.json and static PNG are missing (simulating delayed GitHub Actions).
 const emptyMeta = JSON.stringify({ latestDate: '2026-12-16', days: {} });
 const mockDb = {
   prepare() {
     return {
       bind() {
         return {
           async all() {
             return {
               results: [
                 { round_ms: JSON.stringify([8960, 3666, 34330, 57020, 3221]) },
                 { round_ms: JSON.stringify([3125, 2851, 7767, 20158, 3072]) }
               ]
             };
           }
         };
       }
     };
   }
 };
 const d1Env = { ASSETS: makeAssets(emptyMeta), LEADERBOARD_DB: mockDb };
 const liveApiRes = await apiHardest.onRequest({ request: new Request('https://suberi-santedume.pages.dev/api/daily-hardest'), env: d1Env });
 assert.equal(liveApiRes.status, 200);
 const liveData = await liveApiRes.json();
 assert.equal(liveData.days[yesterday].available, true);
 assert.equal(liveData.days[yesterday].round, 4);
 assert.equal(liveData.days[yesterday].medianMs, 38589);
 assert.equal(liveData.days[yesterday].puzzleId, yesterdayOrder[3]);

 const fallbackOgpRes = await fn.onRequest({ request: new Request('https://suberi-santedume.pages.dev/?card=' + yesterday), env: d1Env });
 const fallbackOgpHtml = await fallbackOgpRes.text();
 assert(fallbackOgpHtml.includes('property="og:image" content="https://suberi-santedume.pages.dev/api/daily-hardest-card.png?date=' + yesterday + '"'), 'missing static PNG must serve dynamic edge PNG');

 const pngRes = await apiCardPng.onRequest({ request: new Request('https://suberi-santedume.pages.dev/api/daily-hardest-card.png?date=' + yesterday), env: d1Env });
 assert.equal(pngRes.status, 200);
 assert.equal(pngRes.headers.get('Content-Type'), 'image/png');
 const pngBytes = Buffer.from(await pngRes.arrayBuffer());
 const tmpPng = path.join(require('os').tmpdir(), 'suberi-edge-test-' + process.pid + '.png');
 fs.writeFileSync(tmpPng, pngBytes);
 const pngDecode = spawnSync('python', ['-c', 'import sys; from PIL import Image; im=Image.open(sys.argv[1]); im.load(); assert im.size==(1200,630), im.size; print("ok")', tmpPng], { encoding: 'utf8' });
 fs.unlinkSync(tmpPng);
 assert.equal(pngDecode.status, 0, pngDecode.stderr);

 // Client loader preserves live API entry against stale static fallback.
 const fakeLive = { latestDate: yesterday, days: { [yesterday]: liveData.days[yesterday] } };
 const fakeStale = { latestDate: '2026-12-16', days: {} };
 run('dailyHardestData = ' + JSON.stringify(fakeLive));
 assert.equal(run('applyDailyHardest(' + JSON.stringify(fakeStale) + ')'), false);
 assert(run('activeDailyHardest()?.puzzleId') === yesterdayOrder[3]);

 // Verify Python daily_order parity with JS dailyOrder across legacy and mixed dates.
 const pyCheck = spawnSync('python', ['-c', [
   'import json, sys',
   'sys.path.insert(0, "scripts")',
   'm = __import__("generate-daily-hardest")',
   'puzzles = json.load(open("dist/puzzles-v2.json", encoding="utf-8"))',
   'dates = ["2026-10-22", "2026-11-03", "2026-11-04", "2026-11-11", "2026-12-09", "2026-12-13", "2026-12-14", "2026-12-31"]',
   'out = {d: [puzzles[i]["id"] for i in m.daily_order(d, puzzles)] for d in dates}',
   'print(json.dumps(out))'
 ].join(';')], { cwd: root, encoding: 'utf8' });
 assert.equal(pyCheck.status, 0, pyCheck.stderr);
 const pyOrders = JSON.parse(pyCheck.stdout);
 for (const [d, ids] of Object.entries(pyOrders)) {
   const jsIds = JSON.parse(run('JSON.stringify(dailyOrder(' + JSON.stringify(d) + ').map(i => puzzles[i].id))'));
   assert.deepStrictEqual(ids, jsIds, 'Python daily_order parity mismatch for ' + d);
 }

 // Verify Python select_hardest_round, 18:00 JST target date cutoff, and update/skip logic.
 const pySelect = spawnSync('python', ['-c', [
   'import datetime as dt, json, sys, tempfile',
   'from pathlib import Path',
   'sys.path.insert(0, "scripts")',
   'm = __import__("generate-daily-hardest")',
   'assert m.select_hardest_round([]) is None',
   'assert m.select_hardest_round([{"roundMs": None}]) is None',
   'picked = m.select_hardest_round([{"roundMs": [3000, 7000, 11000, 5000, 4900]}, {"roundMs": [6000, 6500, 17000, 9400, 6200]}, {"roundMs": [4400, 9700, 16700, 16500, 7300]}, {"roundMs": [22400, 21100, 21000, 60200, 41200]}])',
   'assert picked == {"round": 3, "medianMs": 16850, "players": 4}, picked',
   'jst = dt.timezone(dt.timedelta(hours=9))',
   'assert m.resolve_target_date(dt.datetime(2026, 12, 15, 17, 59, tzinfo=jst)) == "2026-12-14"',
   'assert m.resolve_target_date(dt.datetime(2026, 12, 15, 18, 0, tzinfo=jst)) == "2026-12-15"',
   'assert m.resolve_target_date(dt.datetime(2026, 12, 15, 0, 7, tzinfo=jst)) == "2026-12-14"',
   'puzzles = json.load(open("dist/puzzles-v2.json", encoding="utf-8"))',
   'with tempfile.TemporaryDirectory() as td:',
   '    root = Path(td); dist = root / "dist"; (dist / "assets" / "daily-hardest").mkdir(parents=True); (root / "assets" / "daily-hardest").mkdir(parents=True)',
   '    days = {}',
   '    ch, res = m.update_day_card("2026-12-14", puzzles, days, dist, root, [], m.DEFAULT_API_BASE, is_prep_window=True)',
   '    assert not ch and res["reason"] == "no_entries_yet" and "2026-12-14" not in days',
   '    e1 = [{"roundMs": [1000, 9000, 2000, 3000, 4000]}]',
   '    ch, res = m.update_day_card("2026-12-14", puzzles, days, dist, root, e1, m.DEFAULT_API_BASE, is_prep_window=True)',
   '    assert ch and res["round"] == 2 and (dist / res["image"]).is_file()',
   '    ch2, res2 = m.update_day_card("2026-12-14", puzzles, days, dist, root, e1, m.DEFAULT_API_BASE, is_prep_window=True)',
   '    assert not ch2 and res2["reason"] == "unchanged"',
   '    (root / res["image"]).write_bytes((dist / res["image"]).read_bytes())',
   '    e2 = e1 + [{"roundMs": [1000, 2000, 20000, 3000, 4000]}]',
   '    ch3, res3 = m.update_day_card("2026-12-14", puzzles, days, dist, root, e2, m.DEFAULT_API_BASE, is_backup=True)',
   '    assert not ch3 and res3["reason"] == "already_ready" and days["2026-12-14"]["players"] == 1',
   '    ch4, res4 = m.update_day_card("2026-12-14", puzzles, days, dist, root, e2, m.DEFAULT_API_BASE, is_prep_window=True)',
   '    assert ch4 and res4["players"] == 2 and res4["round"] == 3',
   'print("ok")'
 ].join('\\n')], { cwd: root, encoding: 'utf8' });
 assert.equal(pySelect.status, 0, pySelect.stderr);

 console.log(JSON.stringify({ status: 'passed', checks: ['default daily mode', 'hardest mode UI and isolation', 'shareUrl ?card param', 'Functions OGP rewrite and fallback', 'Python-JS dailyOrder parity', 'hardest selection logic'] }));
})().catch(e => { console.error(e); process.exitCode = 1; });
`;

new Function('require', 'process', 'path', 'root', 'spawnSync', harness + tests)(require, process, path, root, spawnSync);
