// Autoplay fixes 2026-12-08 (speedrun takes special portals + Eternum necklaces; camp skips DPS dummies). Based on autoplay.mjs. Headless; throwaway games only (GIB_SKIP_SAVE on, every
// non-loopback request aborted). Nothing is saved to a real slot, pushed, or uploaded.
//   node tests/autoplay.mjs            (exit 1 on any failure; ~6 min, phases run in parallel browsers)
import puppeteer from "puppeteer-core";
import fs from "fs";
import http from "http";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const ROOT = process.env.ED16_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = fs.mkdtempSync("/tmp/ed16-ap-site-");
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const res = [];
const rec = (name, pass, detail) => { res.push(!!pass); console.log((pass ? "PASS " : "FAIL ") + name + " :: " + JSON.stringify(detail).slice(0, 500)); };

async function open(tag) {
  const dir = "/tmp/ed16-profiles/ap-" + tag + "-" + Date.now();
  fs.mkdirSync(dir, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome-stable", headless: "new", userDataDir: dir, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--mute-audio", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"] });
  const page = await browser.newPage();
  page.setDefaultTimeout(120000);
  await page.setRequestInterception(true);
  page.on("request", (rq) => { const u = rq.url(); if (u.startsWith(url) || u.startsWith("data:") || u.startsWith("blob:")) rq.continue(); else rq.abort(); });
  const errs = [];
  page.on("pageerror", (e) => { if (!/React is not defined/.test(e.message)) errs.push(e.message); });
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem("ed16_owner_ok", "ed16-owner-ok-v1"); } catch {} });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".dc-root");
  const A = (n, ...a) => page.evaluate((n, a) => { const h = window.__ED16_AP; if (!h || typeof h[n] !== "function") return { ok: false, error: "no hook " + n }; try { return h[n](...a); } catch (e) { return { ok: false, error: String(e && e.stack || e) }; } }, n, a);
  for (let i = 0; i < 160; i++) { if ((await A("ready")) === true) break; await sleep(250); }
  await A("skipSave", true);
  return { browser, page, A, errs };
}


async function runUntil(A, secs, done, every = 1000) {
  const t0 = Date.now(); const log = []; let s = null;
  while (Date.now() - t0 < secs * 1000) { await sleep(every); s = await A("state"); log.push(s); if (done(s, log)) break; }
  return { s, log, t: Math.round((Date.now() - t0) / 1000) };
}
async function phasePortal(opts, wantSide, label) {
  const { browser, A, errs } = await open("pt" + label.replace(/\W/g, ""));
  const mk = await A("mk", 8, 1, opts);
  await sleep(500);
  await A("set", 1);
  const r = await runUntil(A, 360, (s) => s.ok && s.depth > 8 && s.area === "dungeon");
  const sides = [...new Set(r.log.map((s) => s.side).filter((x) => x))];
  const states = [...new Set(r.log.map((s) => s.state))];
  rec("Speedrun d8 [" + label + "]: diverted into the " + label + " (" + wantSide + ") and came back, then reached d9 in " + r.t + " s", sides.includes(wantSide) && r.s && r.s.depth > 8 && r.s.done.length > 0 && r.log.findIndex((x) => x.side === wantSide) < r.log.findIndex((x) => x.depth > 8), { sup: mk.sup, sides, states, done: r.s && r.s.done, stats: r.s && r.s.stats });
  rec("no page errors (" + label + ")", errs.length === 0, errs.slice(0, 3));
  await A("set", 0); await browser.close();
}
async function phaseNk() {
  const { browser, A, errs } = await open("nk");
  await A("mk", 8, 1, { bare: true });
  await sleep(500);
  const sc = await A("nkScatter", [0, 1, 2, 3, 4, 5, 6, 7], 8);
  await A("set", 1);
  let atLeave = null;
  const r = await runUntil(A, 400, (s, log) => { if (s.ok && s.depth === 8) atLeave = s; return s.ok && s.depth > 8; });
  const own = atLeave && atLeave.nkOwn;
  rec("Speedrun: walked to and picked up all 8 Eternum necklaces (7 + Prismatic, dropped 8+ steps away) before going down", !!own && own.length === 8 && own.every((x) => x === 1) && atLeave.nkGround.length === 0 && r.s.depth > 8, { placed: sc.placed, own, ground: atLeave && atLeave.nkGround, t: r.t });
  rec("Speedrun: necklace pickups counted as autoplay loot (stats.necklaces = 8)", r.s && r.s.stats.necklaces === 8, { stats: r.s && r.s.stats });
  rec("no page errors (nk)", errs.length === 0, errs.slice(0, 3));
  await A("set", 0); await browser.close();
}
async function phaseCamp(mode) {
  const name = mode === 2 ? "Exploration" : "Speedrun";
  const { browser, A, errs } = await open("camp" + mode);
  await A("mk", 10, 1, {});
  await sleep(500);
  const tc = await A("toCamp", true);
  const s0 = await A("state");
  await A("set", mode);
  const r = await runUntil(A, 120, (s) => s.ok && s.area === "dungeon" && s.depth > 10);
  const inCamp = r.log.filter((s) => s.area === "camp");
  const fought = inCamp.filter((s) => s.state === "fight" || s.state === "enemy").length;
  rec(name + ": from inside the camp DPS hall, leaves camp through NEXT to depth 11 (next five depths) in " + r.t + " s", r.s && r.s.area === "dungeon" && r.s.depth === 11, { tc, end: r.s && [r.s.area, r.s.depth], campSecs: inCamp.length });
  rec(name + ": never fought the DPS dummies in camp", fought === 0, { fought, states: [...new Set(inCamp.map((s) => s.state))], dummySkips: r.s && r.s.stats.dummySkips, dummyHurtStart: s0.dummyHurt });
  rec("no page errors (camp " + name + ")", errs.length === 0, errs.slice(0, 3));
  await A("set", 0); await browser.close();
}
const only = process.argv[2] || "all";
const jobs = [];
if (only === "all" || only === "portals") {
  jobs.push(phasePortal({ vault: true, bare: true }, "vault", "loot cave"));
  jobs.push(phasePortal({ svault: true }, "vault", "super loot cave"));
  jobs.push(phasePortal({ goblin: true, bare: true }, "goblin", "goblin portal"));
  jobs.push(phasePortal({ sgoblin: true }, "goblin", "super goblin portal"));
  jobs.push(phasePortal({ secret: true, bare: true }, "arena", "secret boss portal"));
}
if (only === "all" || only === "nk") jobs.push(phaseNk());
if (only === "all" || only === "camp") { jobs.push(phaseCamp(2)); jobs.push(phaseCamp(1)); }
await Promise.all(jobs);
server.close();
const fails = res.filter((x) => !x).length;
console.log("\n" + (res.length - fails) + "/" + res.length + " passed");
process.exit(fails ? 1 : 0);
