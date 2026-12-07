// Event chests (spider swarm + shrine swarm) and cave (secret arena) bosses, 2026-12-07. Headless; throwaway games only.
// Nothing is saved to a real slot, pushed, or uploaded.   node tests/event-chests.mjs   (exit 1 on any failure)
import puppeteer from "puppeteer-core";
import fs from "fs";
import http from "http";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const ROOT = process.env.ED16_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = fs.mkdtempSync("/tmp/ed16-evc-site-");
const b = spawnSync(path.join(ROOT, "node_modules/.bin/esbuild"), ["src/main.tsx", "--bundle", "--outfile=" + OUT + "/game.js", "--format=iife", "--minify", "--legal-comments=none", "--alias:grok/canvas=./src/grok-canvas.ts", "--jsx=automatic", "--target=es2020"], { cwd: ROOT, encoding: "utf8" });
if (b.status !== 0) { console.log(b.stderr); process.exit(2); }
fs.writeFileSync(OUT + "/index.html", fs.readFileSync(path.join(ROOT, "index.html"), "utf8").replace(/src="game.js[^"]*"/, 'src="game.js"'));
for (const f of fs.readdirSync(ROOT)) if (/^(manifest\.json|icon-.*\.png)$/.test(f)) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
const server = http.createServer((q, r) => {
  const p = q.url.split("?")[0]; const f = path.join(OUT, p === "/" ? "index.html" : p);
  if (!f.startsWith(OUT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": f.endsWith(".js") ? "text/javascript" : f.endsWith(".html") ? "text/html" : "application/octet-stream" }); r.end(fs.readFileSync(f));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const url = "http://127.0.0.1:" + server.address().port + "/";
const dir = "/tmp/ed16-profiles/evc-" + Date.now();
fs.mkdirSync(dir, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome-stable", headless: "new", userDataDir: dir, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--mute-audio"] });
const page = await browser.newPage();
page.setDefaultTimeout(180000);
const errs = [];
page.on("pageerror", (e) => { errs.push(e.message); console.log("PAGEERROR", e.message); });
await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".dc-root");
for (let i = 0; i < 80; i++) { if (await page.evaluate(() => !!window.__ED16_EVC)) break; await new Promise((r) => setTimeout(r, 250)); }
const E = (n, ...a) => page.evaluate((n, a) => { const h = window.__ED16_EVC; if (!h || typeof h[n] !== "function") return { ok: false, error: "no hook " + n }; try { return h[n](...a); } catch (e) { return { ok: false, error: String(e && e.stack || e) }; } }, n, a);
const res = [];
const rec = (name, pass, detail) => { res.push(!!pass); console.log((pass ? "PASS " : "FAIL ") + name + " :: " + JSON.stringify(detail).slice(0, 420)); };
const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

// ---------- tiers ----------
const T = await E("tiers");
rec("6 chest tiers: thresholds 20 / 100 / 200 / 300 / 400 / 500 kills", JSON.stringify(T.tiers.map((t) => t.k)) === "[20,100,200,300,400,500]", T.tiers.map((t) => t.k + " " + t.n));
const tierOf = await E("tierOf", [0, 19, 20, 99, 100, 199, 200, 299, 300, 399, 400, 499, 500, 560, 9999]);
rec("kills -> tier mapping (every 100 kills a tier, 500+ is the top)", JSON.stringify(tierOf) === "[-1,-1,0,0,1,1,2,2,3,3,4,4,5,5,5]", tierOf);
const tops = T.tiers[5];
rec("top tier = triple act boss with three overshields each (3 bosses, ovm 3, pack of 3)", tops.bosses === 3 && tops.ovm === 3 && tops.bN === 3, tops);
rec("chest visuals grow every tier (draw width strictly increasing)", T.tiers.every((t, i) => i === 0 || t.w > T.tiers[i - 1].w), T.tiers.map((t) => t.w));
rec("500 kills is reachable: shrine spawns 18 + 9/s x 60 s, spider cap 560", T.rates.SWARM_BURST + T.rates.SWARM_RATE * T.rates.SWARM_SEC >= 500 && T.rates.SPSW_MAX_TOTAL >= 500 && T.rates.SPSW_BURST + T.rates.SPSW_RATE * T.rates.SPSW_SEC >= 500, T.rates);
const hud = await E("hud", 250);
rec("swarm HUD shows the chest tier and the next threshold", hud.tier === "Silver" && /next Gold 300/.test(hud.line), hud);

// ---------- loot scaling ----------
const D = 350, N = 60;
const st = [];
for (let t = 0; t <= 5; t++) st.push(await E("chestStats", D, t, t >= 4 ? 40 : N));
if (st.some((s) => s.ok === false)) console.log(JSON.stringify(st.find((s) => s.ok === false)).slice(0, 900));
console.log("   chest loot @d" + D + ": " + st.map((s, i) => "T" + i + " " + s.items.toFixed(1) + " items / " + Math.round(s.gold) + "g / " + s.gems.toFixed(1) + " gems").join(" | "));
rec("item count rises with every tier", st.every((s, i) => i === 0 || s.items > st[i - 1].items), st.map((s) => s.items.toFixed(1)));
// gold comes from the act-boss fountain per boss (overshields add items, not gold): rises with the boss count 0 -> 1 -> 2 -> 3
rec("gold rises with the boss count (T0 < T1~T2 < T3~T4 < T5, medians)", st[0].goldMed < st[1].goldMed && Math.min(st[3].goldMed, st[4].goldMed) > Math.max(st[1].goldMed, st[2].goldMed) && st[5].goldMed > Math.max(st[3].goldMed, st[4].goldMed), st.map((s) => Math.round(s.goldMed)));
const tri = await E("tripleStats", D, 40);
const rsp = await E("resplendentStats", D, 40);
console.log("   natural triple act boss (3 ovsh each, x1) @d" + D + ": " + tri.items.toFixed(1) + " items / " + Math.round(tri.gold) + "g / " + tri.gems.toFixed(1) + " gems;  resplendent: " + rsp.items.toFixed(1) + " / " + Math.round(rsp.gold) + "g");
rec("top tier items ~= a natural triple act boss kill (within 12%)", near(st[5].items, tri.items, 0.12), { top: st[5].items, triple: tri.items });
rec("top tier gold ~= a natural triple act boss kill (median, within 15%)", near(st[5].goldMed, tri.goldMed, 0.15), { top: st[5].goldMed, triple: tri.goldMed });
rec("top tier item count == Resplendent Chest hoard (same routine; within 12%)", near(st[5].items, rsp.items, 0.12), { top: st[5].items, rsp: rsp.items });
const st60 = await E("chestStats", 60, 5, 30), tri60 = await E("tripleStats", 60, 30);
rec("top tier ~= natural triple at a shallow depth too (d60, within 15%)", near(st60.items, tri60.items, 0.15), { top: st60.items, triple: tri60.items });

// ---------- event end -> chest ----------
for (const src of ["spider", "shrine"]) {
  for (const [k, want] of [[10, -1], [60, 0], [150, 1], [250, 2], [350, 3], [450, 4], [520, 5]]) {
    const r = await E("endEvent", src, k, 77, k % 3);
    if (want < 0) rec(src + " ends with " + k + " kills: no chest (below 20)", r.n === 0, r);
    else rec(src + " ends with " + k + " kills: tier " + want + " chest on a reachable floor tile next to the hero", r.chest && r.chest.tier === want && r.onFloor && r.reachable && r.notHero && r.clean && r.dist <= 3 && r.chest.src === src, { chest: r.chest, dist: r.dist, banner: r.banner });
  }
  const bad = await E("endEventBad", src, "died");
  rec(src + ": dying in the event drops no chest", bad.n === 0, bad);
  const ck = await E("countKills", src);
  rec(src + ": kills of other foes during the event count too", ck.kills === 2, ck);
}
const fled = await E("endEventBad", "spider", "left");
rec("spider: fleeing the floor drops no chest", fled.n === 0, fled);

// ---------- placement ----------
const pm = await E("placeMany", 300, 60);
rec("300 real floors, random hero tiles: chest always on reachable plain floor, never on hero/portal/chest/shrine/hazard", pm.bad === 0, pm);
rec("...and right next to the hero (within 3 tiles) on almost every floor", pm.far <= 3, { far: pm.far, maxD: pm.maxD });
const bx = await E("placeBoxed");
rec("walled-off pockets beside the hero are skipped; chest lands on the reachable corridor", bx.reachable && bx.onFloor, bx);
const ns = await E("netAndSave");
rec("chest tile turned to wall: safety net moves it to a reachable tile", ns.moved === 1 && ns.after.reachable && ns.after.floor, ns);
{ const k = ns.kept && ns.kept[0], w = ns.want; const same = JSON.stringify(ns.kept) === JSON.stringify([w]);
  rec("save + reload keeps the unopened chest (depth, tier, kills, source; same tile unless that tile is unusable after reload, then a reachable one)", !!k && ns.kept.length === 1 && JSON.stringify(k.slice(2)) === JSON.stringify(w.slice(2)) && ns.keptGood && (same || !ns.wantGoodInG2), { kept: ns.kept, want: w, keptGood: ns.keptGood, wantGoodInG2: ns.wantGoodInG2 }); }
for (const t of [0, 3, 5]) {
  const w = await E("walkOpen", t);
  rec("walking into a tier " + t + " chest opens it (loot lands, chest gone)", w.left === 0 && (w.drops + w.bag) > 0 && w.gold > 0 && /OPENED/.test(w.banner), w);
}

// ---------- cave (secret arena) bosses ----------
for (const [d, np] of [[57, 0], [233, 5], [612, 7]]) {
  const a = await E("arena", d, np);
  const bs = a.bosses || [];
  rec(`arena d${d}: three bosses, all act bosses (act-boss sprite, ${a.ref && a.ref.drawPx}px like the every-5-depths bosses)`, bs.length === 3 && bs.every((e) => e.act > 0 && e.abt !== null && e.drawPx === a.ref.drawPx && e.cb === 1), bs.map((e) => [e.name, e.act, e.drawPx]));
  rec(`arena d${d}: a natural triple pack (same packId, bN 3, three overshields each)`, bs.every((e) => e.bN === 3 && e.ovm === 3 && e.ovn === 3 && e.packId === bs[0].packId), bs.map((e) => [e.bN, e.ovm, e.packId]));
  const base = bs.map((e) => e.mhp / (e.pm || 1));
  rec(`arena d${d}: HP and act shield equal a natural act boss of this depth (before the power roll)`, base.every((h) => Math.abs(h - a.ref.mhp) <= 2) && bs.every((e) => Math.abs((e.mshd / (e.pm || 1)) - a.ref.mshd) <= 2), { base, shd: bs.map((e) => e.mshd / (e.pm || 1)), def: bs.map((e) => e.def), ref: a.ref });
  if (np >= 5) rec(`arena d${d}: x1..x3 power rolled per boss like a natural triple`, bs.every((e) => e.pm >= 1 && e.pm <= 3), bs.map((e) => e.pm));
  const k = await E("arenaKill", "kill");
  rec(`arena d${d}: killing all three: exit portal on floor, reachable, labelled EXIT and marked on the map`, k.live === 0 && k.portal && k.portalOnFloor && k.portalReachable && k.portalLabel === "EXIT" && k.exitMarked, { portal: k.portal, label: k.portalLabel, banner: k.banner });
  rec(`arena d${d}: no act-cleared / camp side effects from the side room`, k.actCleared === a.cleared0, { before: a.cleared0, after: k.actCleared });
  rec(`arena d${d}: act-boss loot fountain dropped (triple-boss scale)`, k.loot.items >= 3 * 3, k.loot);
  for (const op of ["dropPortal", "wallPortal"]) {
    await E("arenaStage", op);
    const t = await E("arenaStage", "tick");
    rec(`arena d${d}: ${op} after the kill -> per-tick net restores a reachable marked exit`, t.portal && t.portalOnFloor && t.portalReachable && t.exitMarked, t.portal);
  }
}
await E("arena", 57, 0);
const silent = await E("arenaKill", "silent");
rec("arena: bosses die off the kill handler (DoT/pet): net still opens the marked exit", silent.portal && silent.portalReachable && silent.exitMarked, silent.portal);
await E("arena", 140, 5);
const rl = await E("arenaStage", "reload");
rec("arena save + reload keeps the act-boss triple", rl.area === "arena" && rl.bosses.length === 3 && rl.bosses.every((e) => e.act > 0 && e.ovm === 3), rl.bosses && rl.bosses.map((e) => [e.act, e.ovm, e.pm]));
const lg = await E("arenaLegacy", 57);
rec("old save inside an arena (mini-boss-sized bosses) is upgraded on load: act bosses, power, HP fraction and overshields kept", lg.ok && lg.post.length === 3 && lg.post.every((e, i) => e.act > 0 && e.abt !== null && e.pm === lg.pre[i].pm && Math.abs(e.frac - lg.pre[i].frac) < 0.01 && e.ovn === lg.pre[i].ovn && e.cb === 1), lg);

rec("no page errors", errs.length === 0, errs.slice(0, 3));
await browser.close(); server.close(); fs.rmSync(OUT, { recursive: true, force: true });
console.log(JSON.stringify({ passed: res.filter(Boolean).length, total: res.length }));
process.exit(res.every(Boolean) ? 0 : 1);
