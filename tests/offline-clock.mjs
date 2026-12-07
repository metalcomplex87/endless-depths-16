// Offline excavation clock (2026-12-07). Headless; throwaway games from a COPY of a save; local mock relays only
// (never the real relay, never a real slot). node tests/offline-clock.mjs   (exit 1 on any failure)
import puppeteer from "puppeteer-core";
import fs from "fs";
import http from "http";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const ROOT = process.env.ED16_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = process.env.RICHARD_FILE || "/tmp/ed16-richard-copy.txt";
const CODE = fs.readFileSync(SRC, "utf8").replace(/\s+/g, "");
const OUT = fs.mkdtempSync("/tmp/ed16-clock-site-");
const b = spawnSync(path.join(ROOT, "node_modules/.bin/esbuild"), ["src/main.tsx", "--bundle", "--outfile=" + OUT + "/game.js", "--format=iife", "--minify", "--legal-comments=none", "--alias:grok/canvas=./src/grok-canvas.ts", "--jsx=automatic", "--target=es2020"], { cwd: ROOT, encoding: "utf8" });
if (b.status !== 0) { console.log(b.stderr); process.exit(2); }
fs.writeFileSync(OUT + "/index.html", fs.readFileSync(path.join(ROOT, "index.html"), "utf8").replace(/src="game.js[^"]*"/, 'src="game.js"'));
for (const f of fs.readdirSync(ROOT)) if (/^(manifest\.json|icon-.*\.png)$/.test(f)) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
const listen = (srv) => new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok(srv.address().port)));
const site = http.createServer((q, r) => {
  const p = q.url.split("?")[0]; const f = path.join(OUT, p === "/" ? "index.html" : p);
  if (!f.startsWith(OUT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": f.endsWith(".js") ? "text/javascript" : f.endsWith(".html") ? "text/html" : "application/octet-stream" }); r.end(fs.readFileSync(f));
});
const sitePort = await listen(site);
// mock relay: answers the clock probe (?since=) with its own "server now" = real now + offset, after a delay; nothing stored
const H = 3600000;
const mocks = [];
function mockRelay(offsetMs, delayMs) {
  const st = { sinceHits: 0 };
  const srv = http.createServer((q, r) => {
    const hdr = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Cache-Control": "no-store" };
    const u = new URL(q.url, "http://x");
    if (q.method === "OPTIONS") { r.writeHead(204, hdr); return r.end(); }
    if (q.method === "POST") { q.resume(); q.on("end", () => { r.writeHead(200, hdr); r.end(JSON.stringify({ ok: true, name: "mock" })); }); return; }
    if (u.searchParams.has("since")) { st.sinceHits++; setTimeout(() => { r.writeHead(200, hdr); r.end(JSON.stringify({ ok: true, now: Date.now() + offsetMs, more: false, saves: [] })); }, delayMs); return; }
    r.writeHead(200, hdr); r.end(JSON.stringify({ ok: true, none: true }));
  });
  mocks.push(srv);
  return { srv, st };
}
const relayA = mockRelay(2 * H, 0);          // device clock 2 h behind the server
const relayB = mockRelay(0, 6000);           // slow relay: the credit must wait for it
const portA = await listen(relayA.srv), portB = await listen(relayB.srv);
const deadPort = await listen(http.createServer()); // then closed: an unreachable relay (offline)
mocks.push(null);

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome-stable", headless: "new", userDataDir: fs.mkdtempSync("/tmp/ed16-profiles-clock-"), args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--mute-audio"] });
const res = [];
const rec = (name, pass, detail) => { res.push(!!pass); console.log((pass ? "PASS " : "FAIL ") + name + " :: " + JSON.stringify(detail).slice(0, 460)); };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
async function open(relay) {
  const page = await browser.newPage();
  page.setDefaultTimeout(120000);
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  const host = "127.0.0.1:" + sitePort;
  await page.setRequestInterception(true);
  page.on("request", (req) => { try { const u = new URL(req.url()); if (u.hostname === "127.0.0.1" || u.protocol === "data:" || u.protocol === "blob:") req.continue(); else req.abort(); } catch { req.abort(); } });
  await page.goto("http://" + host + "/?bktest=1&bkrelay=" + encodeURIComponent("http://127.0.0.1:" + relay) + "&t=" + Date.now(), { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__ED16_MINE);
  const M = (fn, ...a) => page.evaluate((fn, a) => window.__ED16_MINE[fn](...a), fn, a);
  return { page, M };
}
const wipe = (page) => page.evaluate(async () => { try { localStorage.clear(); sessionStorage.clear(); } catch {} try { document.cookie.split(";").forEach((c) => { document.cookie = c.split("=")[0].trim() + "=;expires=Thu, 01 Jan 1970 00:00:00 GMT"; }); } catch {} try { const dbs = indexedDB.databases ? await indexedDB.databases() : []; for (const d of dbs) if (d.name) indexedDB.deleteDatabase(d.name); } catch {} });

// ---------------- page A: relay reachable, device clock 2 h behind the server ----------------
{
  const { page, M } = await open(portA);
  await page.waitForFunction(() => window.__ED16_MINE.clock().done, { timeout: 30000 });
  const ck = await M("clock");
  rec("clock syncs to the relay server's time (device 2 h behind -> offset ~ +2 h)", ck.src === "relay" && near(ck.off, 2 * H, 5000) && ck.settled, ck);

  // crew: a fresh game at depth 60 with 3 Epic pets, empty chest
  const crew = async (n, rar, depth = 60) => { await M("setup", null, { gold: 1e15, depth }); const ids = await M("addPets", n, rar); for (const id of ids) { await M("buySlot"); await M("assign", id); } await M("clearBox"); return M("state"); };
  let st = await crew(3, 4);
  const code20 = await M("codeAgo", 20 * H);      // saved 20 h ago (server timeline), then the player left
  await M("resetCredited");
  await wipe(page);                                // history / site data wiped while away
  const keys = await M("storageKeys");
  let r = await M("loadAndTick", code20, 1);
  rec("history wiped (no localStorage/sessionStorage/cookies/IndexedDB): 20 h away is credited from the stamp inside the save", keys === 0 && near(r.credHrs, 20, 0.02) && (r.box > 0 || r.gd > 0), { keys, ...r });
  rec("elapsed uses the server clock, not the device clock (device-only would give 18 h)", near(r.credHrs, 20, 0.02) && !near(r.credHrs, 18, 0.5), r.credHrs);
  rec("stamp moves to 'now' only after the credit", r.t1 > r.t0 && near(r.t1 - r.t0, 20 * H, 60000), { t0: r.t0, t1: r.t1 });

  // no double award: the same old save loaded again, and the credited game saved + loaded again
  const again = await M("loadAndTick", code20, 1);
  rec("loading the same pre-credit save a second time gives no second award", again.credHrs === 0 && again.box === 0 && again.gd === 0, again);
  await M("resetCredited");
  r = await M("loadAndTick", code20, 1);
  const afterCode = await M("code");
  const re = await M("loadAndTick", afterCode, 1);
  rec("the save written right after the credit carries the new stamp: reloading it awards nothing", re.credHrs === 0 && re.box === 0 && re.gd === 0 && near(re.t0, r.t1, 2000), { credited: r.credHrs, reload: re });

  // a save written BEFORE the offline tick (autosave / load path) keeps the old stamp
  await M("resetCredited");
  const preSave = await page.evaluate((c) => { const M = window.__ED16_MINE; return c; }, code20);
  const sv = await page.evaluate((c) => { const M = window.__ED16_MINE; M.setClock(null); return c; }, preSave);
  // decode -> re-encode without ticking (what an autosave before the first frame would write)
  const reenc = await page.evaluate((c) => { const M = window.__ED16_MINE; M.setup(c, { gold: 1e15 }); return M.code(); }, sv);
  const st2 = await page.evaluate(() => window.__ED16_MINE.state());
  r = await M("loadAndTick", reenc, 1);
  rec("a save written after loading but before the offline tick keeps the old stamp (full 20 h still credited)", near(r.credHrs, 20, 0.05), { credHrs: r.credHrs, stampKept: st2.mine && st2.mine.t });

  // old save without mn.t: falls back to the save's own lastSaved field (never 'now')
  await crew(3, 4); await M("resetCredited");
  const old10 = await M("codeAgo", 10 * H, true);
  r = await M("loadAndTick", old10, 1);
  rec("old save with no excavation stamp: falls back to the save's lastSaved time (10 h credited)", near(r.credHrs, 10, 0.02), r);

  // clamps
  await crew(3, 4); await M("resetCredited");
  r = await M("loadAndTick", await M("codeAgo", 5 * 24 * H), 1);
  rec("multi-day absence is capped at 72 h", near(r.credHrs, 72, 1e-6), r);
  await crew(3, 4); await M("resetCredited");
  r = await M("loadAndTick", await M("codeAgo", -60 * 1000), 1);
  rec("stamp slightly in the future (clock skew): elapsed clamps to 0, no credit, stamp kept", r.credHrs === 0 && r.box === 0 && r.gd === 0 && r.t1 === r.t0, r);
  await crew(3, 4); await M("resetCredited");
  r = await M("loadAndTick", await M("codeAgo", -2 * H), 1);
  rec("stamp far in the future (clock ran ahead): no credit, clock restarts from now", r.credHrs === 0 && r.box === 0 && r.t1 < r.t0, r);

  // scaling with crew size and rarity (24 h, empty chest, same depth)
  const sc = {};
  for (const [k, n, rar] of [["1 Normal", 1, 0], ["1 Epic", 1, 4], ["1 Prismatic", 1, 7], ["5 Prismatic", 5, 7], ["10 Prismatic", 10, 7]]) {
    await crew(n, rar); await M("resetCredited");
    r = await M("loadAndTick", await M("codeAgo", 24 * H), 1);
    const c = await M("state");
    sc[k] = { crew: r.crew, frac: await M("crewFrac", new Array(n).fill(rar)), finds: r.box, gold: Math.round(r.gd), hrs: r.credHrs };
  }
  rec("credit scales with pet rarity (1 Normal < 1 Epic < 1 Prismatic share)", sc["1 Normal"].frac < sc["1 Epic"].frac && sc["1 Epic"].frac < sc["1 Prismatic"].frac && sc["1 Normal"].gold < sc["1 Prismatic"].gold, sc);
  rec("credit scales with pet count (1 < 5 < 10 Prismatic: finds and gold)", sc["1 Prismatic"].finds < sc["5 Prismatic"].finds && sc["5 Prismatic"].finds < sc["10 Prismatic"].finds && sc["1 Prismatic"].gold < sc["5 Prismatic"].gold && sc["5 Prismatic"].gold < sc["10 Prismatic"].gold && near(sc["10 Prismatic"].gold / sc["5 Prismatic"].gold, 2, 0.15), sc);
  await crew(0, 0); await M("resetCredited");
  r = await M("loadAndTick", await M("codeAgo", 24 * H), 1);
  rec("no hired pets: no credit", r.credHrs === 0 && r.box === 0 && r.gd === 0, r);

  // a chest that is already full still receives better finds (the old code salvaged every new find -> 'zero items')
  await M("setup", CODE, { gold: 1e15 });
  st = await M("state");
  const lowBefore = st.mine ? st.mine.gearRar.slice(0, 3).reduce((a, b) => a + b, 0) + st.mine.gemRar.slice(0, 3).reduce((a, b) => a + b, 0) : -1;
  await M("resetCredited");
  r = await M("loadAndTick", await M("codeAgo", 18 * H), 1);
  const st3 = await M("state");
  const lowAfter = st3.mine.gearRar.slice(0, 3).reduce((a, b) => a + b, 0) + st3.mine.gemRar.slice(0, 3).reduce((a, b) => a + b, 0);
  rec("full chest (400, real save copy): new better finds replace the lowest ones instead of all being salvaged", st.mine && st.mine.box === 400 && st3.mine.box === 400 && lowAfter < lowBefore && near(r.credHrs, 18, 0.02), { boxBefore: st.mine && st.mine.box, lowBefore, lowAfter, gd: Math.round(r.gd), crew: r.crew });
  await page.close();
}

// ---------------- page B: slow relay -> the credit waits for the server clock ----------------
{
  const { page, M } = await open(portB);
  await M("setup", null, { gold: 1e15, depth: 60 }); const ids = await M("addPets", 3, 4); for (const id of ids) { await M("buySlot"); await M("assign", id); }
  const code = await M("codeAgo", 6 * H);
  const early = await M("loadAndTick", code, 1);
  rec("before the relay answers, the offline tick waits: stamp untouched, nothing credited", early.settled === false && early.credHrs === 0 && early.t1 === early.t0, early);
  await page.waitForFunction(() => window.__ED16_MINE.clock().done, { timeout: 30000 });
  await M("resetCredited");
  const late = await M("loadAndTick", code, 1);
  rec("once the relay answered, the same save is credited normally", late.settled && near(late.credHrs, 6, 0.05), late);
  await page.close();
}

// ---------------- page C: relay unreachable (offline) -> device clock ----------------
{
  const deadSrv = mocks[mocks.length - 1];
  const { page, M } = await open(deadPort);
  await page.waitForFunction(() => window.__ED16_MINE.clock().settled, { timeout: 30000 });
  const ck = await M("clock");
  await M("setup", null, { gold: 1e15, depth: 60 }); const ids = await M("addPets", 2, 7); for (const id of ids) { await M("buySlot"); await M("assign", id); }
  await M("resetCredited");
  const r = await M("loadAndTick", await M("codeAgo", 9 * H), 1);
  rec("offline (relay unreachable): falls back to the device clock and still credits", ck.src === "device" && ck.off === 0 && near(r.credHrs, 9, 0.02), { ck, r });
  await page.close();
}

await browser.close();
site.close(); for (const m of mocks) if (m) m.close();
const passed = res.filter(Boolean).length;
console.log(JSON.stringify({ passed, total: res.length }));
process.exit(passed === res.length ? 0 : 1);
