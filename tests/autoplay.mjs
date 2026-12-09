// Autoplay (Off / Speedrun / Exploration), 2026-12-07. Headless; throwaway games only (GIB_SKIP_SAVE on, every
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

// ---------- UI: default Off, HUD button cycles, persistence, manual cancel, Off is inert ----------
async function phaseUi() {
  const { browser, page, A, errs } = await open("ui");
  const s0 = await A("state");
  const st0 = await page.evaluate(() => localStorage.getItem("ed16_autoplay"));
  rec("fresh device: autoplay defaults to Off (nothing stored)", s0.mode === 0 && st0 === null, { mode: s0.mode, store: st0 });
  await A("mk", 8, 1, {});
  await sleep(500);
  const p0 = (await A("state")).hero;
  await sleep(4000);
  const p1 = (await A("state")).hero;
  rec("Off: the hero does not move on its own (manual play unchanged)", p0[0] === p1[0] && p0[1] === p1[1], { p0, p1 });
  const lbl = async () => page.evaluate(() => { const b = document.querySelector(".dc-auto"); return b ? { t: b.textContent, c: b.className, r: (() => { const q = b.getBoundingClientRect(); return [Math.round(q.x), Math.round(q.y), Math.round(q.width), Math.round(q.height)]; })() } : null; });
  const l0 = await lbl();
  rec("HUD AUTO button is shown in play", !!l0 && /AUTO/.test(l0.t), l0);
  const seq = [];
  for (let i = 0; i < 3; i++) { await page.tap(".dc-auto"); await sleep(250); const l = await lbl(); const s = await A("state"); seq.push([l.t, s.mode, s.store]); }
  rec("tapping AUTO cycles Off -> Speedrun -> Exploration -> Off and stores it", JSON.stringify(seq.map((x) => x[1])) === "[1,2,0]" && /SPEED/.test(seq[0][0]) && /EXPLR/.test(seq[1][0]) && /AUTO/.test(seq[2][0]) && seq[0][2] === "1" && seq[1][2] === "2" && seq[2][2] === "0", seq);
  await A("set", 1);
  await sleep(1500);
  await page.keyboard.down("ArrowRight"); await sleep(120); await page.keyboard.up("ArrowRight");
  await sleep(300);
  const sc = await A("state");
  rec("a manual move key cancels autoplay cleanly", sc.mode === 0 && sc.store === "0" && sc.gmode === "play", { mode: sc.mode, store: sc.store, cancels: sc.stats.cancels });
  await A("set", 2);
  await A("set", 0); await A("set", 2); // leave Exploration stored, then open the game again in a second tab of the same profile
  const p2 = await browser.newPage();
  await p2.setRequestInterception(true);
  p2.on("request", (rq) => { const u = rq.url(); if (u.startsWith(url) || u.startsWith("data:") || u.startsWith("blob:")) rq.continue(); else rq.abort(); });
  await page.evaluate(() => window.__ED16_AP.set(0) && 0).catch(() => 0);
  await page.evaluate(() => localStorage.setItem("ed16_autoplay", "2"));
  await page.close();
  await p2.goto(url, { waitUntil: "domcontentloaded" });
  await p2.waitForSelector(".dc-root");
  const B = (n, ...a) => p2.evaluate((n, a) => window.__ED16_AP[n](...a), n, a);
  for (let i = 0; i < 160; i++) { if ((await p2.evaluate(() => !!(window.__ED16_AP && window.__ED16_AP.ready()))) === true) break; await sleep(250); }
  await B("skipSave", true);
  const sr = await B("state");
  const st2 = await p2.evaluate(() => localStorage.getItem("ed16_autoplay"));
  rec("the chosen mode survives reopening the game (own localStorage key, not in the save)", sr.mode === 2 && st2 === "2", { mode: sr.mode, store: st2 });
  await B("set", 0);
  rec("no page errors (ui)", errs.length === 0, errs.slice(0, 3));
  await browser.close();
}

async function runUntil(A, secs, done, every = 1000) {
  const t0 = Date.now(); const log = []; let s = null;
  while (Date.now() - t0 < secs * 1000) { await sleep(every); s = await A("state"); log.push(s); if (done(s, log)) break; }
  return { s, log, t: Math.round((Date.now() - t0) / 1000) };
}

// ---------- Speedrun: next depth on a normal floor; act floor via boss -> camp -> next depth ----------
async function phaseSpeed(depth, tag) {
  const { browser, A, errs } = await open("sp" + tag);
  const mk = await A("mk", depth, 1, { vault: depth % 5 !== 0 });
  await sleep(500);
  await A("set", 1);
  const r = await runUntil(A, 200, (s) => s.ok && s.depth > depth && s.area === "dungeon");
  const enteredCave = r.log.some((s) => s.side !== "" );
  const camp = r.log.some((s) => s.area === "camp");
  rec("Speedrun d" + depth + ": reaches the next depth" + (depth % 5 === 0 ? " (act boss -> camp portal -> proceed)" : "") + " in " + r.t + " s", r.s && r.s.depth > depth, { depth: r.s && r.s.depth, t: r.t, camp, stats: r.s && r.s.stats, mk });
  if (depth % 5 !== 0) rec("Speedrun d" + depth + ": takes the loot cave on the way (2026-12-08: special portals are no longer skipped)", enteredCave, { portals: mk.portals });
  else rec("Speedrun d" + depth + ": went through camp after the act boss", camp, {});
  rec("no page errors (speedrun d" + depth + ")", errs.length === 0, errs.slice(0, 3));
  await A("set", 0);
  await browser.close();
}

// ---------- Exploration: full map + events + every portal before the ladder ----------
async function phaseExplore(opts, tag) {
  const { browser, A, errs } = await open("ex" + tag);
  const mk = await A("mk", 8, 1, opts);
  await sleep(500);
  await A("set", 2);
  let last8 = null;
  const r = await runUntil(A, 600, (s) => { if (s.ok && s.depth === 8 && s.area === "dungeon" && s.side === "") last8 = s; return s.ok && s.depth > 8; });
  const sides = [...new Set(r.log.map((s) => s.side).filter((x) => x))];
  const want = mk.portals.filter((k) => k === "vault" || k === "secret" || k === "goblin").map((k) => (k === "secret" ? "arena" : k));
  rec("Exploration [" + tag + "]: leaves d8 only after the map is fully revealed (" + r.t + " s)", r.s && r.s.depth > 8 && last8 && last8.unseenReach === 0, { t: r.t, unseenReach: last8 && last8.unseenReach, stats: r.s && r.s.stats });
  rec("Exploration [" + tag + "]: entered every side portal and came back (" + want.join(",") + ")", want.every((k) => sides.includes(k)) && r.s && r.s.side === "", { want, sides, done: r.s && r.s.done });
  if (opts.shrine) rec("Exploration [" + tag + "]: activated the shrine, fought the swarm, opened its event chest", !!last8 && last8.shrine && last8.shrine.used && r.log.some((s) => s.swarm) && last8.evc === 0, { shrine: last8 && last8.shrine, evc: last8 && last8.evc, swarmSeen: r.log.some((s) => s.swarm) });
  rec("Exploration [" + tag + "]: every chest on d8 opened before leaving", !!last8 && last8.chestsLeft === 0, { chestsLeft: last8 && last8.chestsLeft });
  if (!(r.s && r.s.depth > 8)) for (let i = 0; i < r.log.length; i += 15) { const s = r.log[i]; console.log("   [" + tag + "] " + i + "s " + s.state + " side=" + s.side + " unseen=" + s.unseenReach + " en=" + s.enemies + " hero=" + s.hero + " rep=" + s.stats.repaths); }
  rec("no page errors (exploration " + tag + ")", errs.length === 0, errs.slice(0, 3));
  await A("set", 0);
  await browser.close();
}

const only = process.argv[2] || "all";
const jobs = [];
if (only === "all" || only === "ui") jobs.push(phaseUi());
if (only === "all" || only === "speed") { jobs.push(phaseSpeed(8, "a")); jobs.push(phaseSpeed(10, "b")); }
if (only === "all" || only === "explore") { jobs.push(phaseExplore({ shrine: true, vault: true }, "shrine+vault")); jobs.push(phaseExplore({ secret: true, goblin: true }, "arena+goblin")); }
await Promise.all(jobs);
server.close();
const fails = res.filter((x) => !x).length;
console.log("\n" + (res.length - fails) + "/" + res.length + " passed");
process.exit(fails ? 1 : 0);
