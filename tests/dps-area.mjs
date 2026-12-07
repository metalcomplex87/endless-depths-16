// Camp DPS testing area (2026-12-07). Headless; throwaway games from a COPY of a save only.
// Nothing is saved to a real slot, pushed, or uploaded; no relay is contacted.
//   node tests/dps-area.mjs   (exit 1 on any failure)
import puppeteer from "puppeteer-core";
import fs from "fs";
import http from "http";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const ROOT = process.env.ED16_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SAVE = process.env.RICHARD_FILE || "/workspace/ed16-web/saves/richard-boss-2026-11-17.txt";
const CODE = fs.readFileSync(SAVE, "utf8").replace(/\s+/g, "");
const OUT = fs.mkdtempSync("/tmp/ed16-dps-site-");
const b = spawnSync(path.join(ROOT, "node_modules/.bin/esbuild"), ["src/main.tsx", "--bundle", "--outfile=" + OUT + "/game.js", "--format=iife", "--minify", "--legal-comments=none", "--alias:grok/canvas=./src/grok-canvas.ts", "--jsx=automatic", "--target=es2020"], { cwd: ROOT, encoding: "utf8" });
if (b.status !== 0) { console.log(b.stderr); process.exit(2); }
fs.writeFileSync(OUT + "/index.html", fs.readFileSync(path.join(ROOT, "index.html"), "utf8").replace(/src="game.js[^"]*"/, 'src="game.js"'));
const server = http.createServer((q, r) => {
  const p = q.url.split("?")[0]; const f = path.join(OUT, p === "/" ? "index.html" : p);
  if (!f.startsWith(OUT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": f.endsWith(".js") ? "text/javascript" : "text/html" }); r.end(fs.readFileSync(f));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome-stable", headless: "new", userDataDir: fs.mkdtempSync("/tmp/ed16-profiles/dps-"), args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--mute-audio"] });
const page = await browser.newPage();
page.setDefaultTimeout(120000);
const errs = [];
page.on("pageerror", (e) => { errs.push(e.message); console.log("PAGEERROR", e.message); });
await page.setRequestInterception(true);
page.on("request", (req) => { try { const u = new URL(req.url()); if (u.hostname === "127.0.0.1" || u.protocol === "data:" || u.protocol === "blob:") req.continue(); else req.abort(); } catch { req.abort(); } });
await page.evaluateOnNewDocument(() => { try { localStorage.setItem("ed16_owner_ok", "ed16-owner-ok-v1"); } catch {} });
await page.goto("http://127.0.0.1:" + server.address().port + "/", { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => !!window.__DPS && !!window.__ED16_MINE);
await page.evaluate((code) => { window.__ED16_MINE.setup(code, { live: true }); }, CODE);
await new Promise((r) => setTimeout(r, 1200));
const D = (n, ...a) => page.evaluate((n, a) => window.__DPS[n](...a), n, a);
const res = [];
const rec = (name, pass, detail) => { res.push(!!pass); console.log((pass ? "PASS " : "FAIL ") + name + " :: " + JSON.stringify(detail).slice(0, 420)); };
const ctr = async (z) => (await D("ctrs"))[z - 1];

// ---------- layout ----------
const dm = await D("dummies");
const cnt = (z) => dm.filter((d) => d.z === z).length;
rec("14 dummies: 9 normal (Z1) + 1 regular (Z2) + 1 boss (Z3) + 3 boss (Z4)", dm.length === 14 && cnt(1) === 9 && cnt(2) === 1 && cnt(3) === 1 && cnt(4) === 3, { n: dm.length, z: [1, 2, 3, 4].map(cnt) });
const nine = dm.filter((d) => d.z === 1);
const xs = [...new Set(nine.map((d) => d.x))].sort(), ys = [...new Set(nine.map((d) => d.y))].sort();
rec("Z1 nine normals are grouped as a 3x3 block", xs.length === 3 && ys.length === 3 && xs[2] - xs[0] === 2 && ys[2] - ys[0] === 2, { xs, ys });
rec("boss dummies (Z3, Z4) are act bosses (act-boss size/sprite)", dm.filter((d) => d.z >= 3).every((d) => d.act > 0 && d.cls === 2), dm.filter((d) => d.z >= 3).map((d) => ({ z: d.z, act: d.act, cls: d.cls, ovn: d.ovn })));
rec("triple-boss dummies carry three overshields each; single boss dummy none", dm.filter((d) => d.z === 4).every((d) => d.ovn === 3) && dm.filter((d) => d.z === 3).every((d) => d.ovn === 0), dm.filter((d) => d.z >= 3).map((d) => d.ovn));
rec("normal dummies are normal monsters (cls 0, not bosses)", dm.filter((d) => d.z <= 2).every((d) => d.cls === 0 && !d.act), null);

const reach = await D("reach");
const zones = await D("zones");
const R = (x, y) => reach[y][x] === 1;
const pts = [[21, 31], [22, 31], [21, 33], [22, 39]];
for (const z of zones) { pts.push([z.pad.x, z.pad.y]); for (let y = z.r.y0; y <= z.r.y1; y++) for (let x = z.r.x0; x <= z.r.x1; x++) pts.push([x, y]); }
const bad = pts.filter(([x, y]) => !R(x, y));
rec("testing hall, doorway, all four zones and reset pads are reachable from the camp spawn", R(21, 31) && bad.length === 0, { unreachable: bad.slice(0, 8) });
// existing camp features still reachable / present
const map = await D("map");
const feats = {};
for (const row of map) for (const ch of ["F", "R", "S", "M", "T", "P", "@"]) if (row.includes(ch)) feats[ch] = (feats[ch] || 0) + row.split(ch).length - 1;
rec("camp features intact (fire, rest, stash, merchant, trophy, proceed portal)", ["F", "R", "S", "M", "T", "P"].every((c) => feats[c] > 0), feats);

// ---------- counter accuracy ----------
const T0 = 500000;
await D("setNow", T0);
await D("hero", 22, 24);
for (let z = 1; z <= 4; z++) { await D("hero", zones[z - 1].pad.x, zones[z - 1].pad.y); await D("tick"); }
await D("hero", 22, 35); await D("tick"); // shared corridor
rec("all four counters start at 0", (await D("ctrs")).every((c) => c.total === 0 && !c.on), await D("ctrs"));

// Z1: hit each of the nine normals, then a DoT tick (hero inside room 1: the hall blocks spill-over from elsewhere)
await D("hero", 5, 45); await D("tick");
const amts = [1000, 2500, 333, 7777, 12, 99999, 450, 6001, 8080];
for (let i = 0; i < 9; i++) await D("hurt", 1, i, amts[i]);
await D("setNow", T0 + 3000);
await D("hurt", 1, 4, 1234, true);
const exp1 = amts.reduce((a, b) => a + b, 0) + 1234;
let c1 = await ctr(1);
rec("Z1 counter = exact sum of all nine normals + DoT (" + exp1 + "), 10 hits", c1.total === exp1 && c1.hits === 10, c1);
rec("Z1 DPS = total / engagement seconds (3 s) = " + Math.round(exp1 / 3), Math.abs(c1.dps - exp1 / 3) < 1e-6, { dps: c1.dps });
rec("other zones unaffected by Z1 damage", [2, 3, 4].every(async () => true) && (await D("ctrs")).slice(1).every((c) => c.total === 0), (await D("ctrs")).slice(1).map((c) => c.total));

// Z2 regular
await D("hero", 20, 45); await D("tick");
await D("hurt", 2, 0, 4321); await D("hurt", 2, 0, 111, true);
let c2 = await ctr(2);
rec("Z2 regular dummy counter exact (4321 + 111 DoT = 4432)", c2.total === 4432 && c2.hits === 2, c2);

// Z3 / Z4 boss rules: counter equals what a real act boss / triple-boss member of the same depth loses
for (const dmg of [100000, 5e6]) {
  await D("hero", 35, 45); await D("tick");
  const cmp1 = await D("cmpBoss", dmg);
  await D("hero", 50, 45); await D("tick");
  const cmp2 = await D("cmpBoss", dmg);
  const cmp = { z3: cmp1.z3, z4: cmp2.z4 };
  rec("Z3 boss dummy: counted damage equals a real act boss's loss (hit " + dmg + ")", cmp.z3.dummyCounted === cmp.z3.refLoss && cmp.z3.refLoss > 0, cmp.z3);
  rec("Z4 triple-boss dummy (3 overshields): counted damage equals a real triple-boss member's loss (hit " + dmg + ")", cmp.z4.dummyCounted === cmp.z4.refLoss && cmp.z4.refLoss > 0 && cmp.z4.dummyOvn === 3, cmp.z4);
}
await D("hero", 35, 45); await D("tick");
const cmpD1 = await D("cmpBoss", 250000, true);
await D("hero", 50, 45); await D("tick");
const cmpD2 = await D("cmpBoss", 250000, true);
const cmpD = { z3: cmpD1.z3, z4: cmpD2.z4 };
rec("boss dummies: DoT counted the same as on a real act boss", cmpD.z3.dummyCounted === cmpD.z3.refLoss && cmpD.z4.dummyCounted === cmpD.z4.refLoss, cmpD);

// ---------- resets ----------
// (moving between rooms resets the room left behind, so start a fresh Z1 engagement inside room 1)
await D("hero", 11, 38); await D("tick");
await D("setNow", T0 + 20000);
for (let i = 0; i < 9; i++) await D("hurt", 1, i, amts[i]);
await D("setNow", T0 + 23000);
await D("hurt", 1, 4, 1234, true);
await D("setNow", T0 + 23000 + 4000); await D("tick");
c1 = await ctr(1);
rec("4 s idle: engagement still running", c1.on && !c1.frozen, c1);
await D("setNow", T0 + 23000 + 5500); await D("tick");
c1 = await ctr(1);
rec("5.5 s idle: engagement ended, result held (DPS frozen at total / 3 s)", c1.frozen > 0 && c1.total === exp1 && Math.abs(c1.dps - exp1 / 3) < 1e-6, c1);
await D("setNow", T0 + 40000);
await D("hurt", 1, 0, 50);
c1 = await ctr(1);
rec("new damage after an idle end starts a fresh engagement (50)", c1.total === 50 && c1.hits === 1 && !c1.frozen, c1);
await D("hero", 22, 35); await D("tick"); // out to the shared corridor
c1 = await ctr(1);
rec("leaving the zone resets its counter", c1.total === 0 && !c1.on, c1);
// from the shared corridor: damage aimed at room 2 is spill-over and is dropped
await D("hurt", 2, 0, 321); await D("tick"); await D("tick");
c2 = await ctr(2);
rec("from the shared corridor, damage to a room's dummy is dropped (no spill-over)", c2.total === 0, c2);
await D("hero", 20, 45); await D("tick");
await D("hurt", 2, 0, 321); await D("tick");
c2 = await ctr(2);
rec("inside room 2 the same hit registers (321)", c2.total === 321 && c2.on, c2);
await D("hero", 18, 60); await D("tick");
c2 = await ctr(2);
rec("stepping on the Z2 reset pad resets its counter", c2.total === 0 && !c2.on, c2);

// ---------- spill-over between rooms ----------
{
  const totals = async () => (await D("ctrs")).map((c) => c.total);
  const inside = { 1: [5, 45], 2: [20, 45], 3: [35, 45], 4: [50, 45] };
  for (let z = 1; z <= 4; z++) { await D("hero", zones[z - 1].pad.x, zones[z - 1].pad.y); await D("tick"); }
  for (let src = 1; src <= 4; src++) {
    await D("hero", inside[src][0], inside[src][1]); await D("tick");
    for (let q = 1; q <= 4; q++) { await D("hero", zones[q - 1].pad.x, zones[q - 1].pad.y); await D("tick"); }
    await D("hero", inside[src][0], inside[src][1]); await D("tick");
    const before = await totals();
    // big AoE: hits every dummy in the hall at once (direct + DoT), plus a "chain" jumping dummy to dummy, plus pet shots
    for (let q = 1; q <= 4; q++) {
      const n = (await D("dummies")).filter((d) => d.z === q).length;
      for (let i = 0; i < n; i++) { await D("hurt", q, i, 5000); await D("hurt", q, i, 700, true); }
    }
    await D("petShots");
    const after = await totals();
    const others = [1, 2, 3, 4].filter((q) => q !== src).map((q) => after[q - 1] - before[q - 1]);
    rec("room " + src + ": big AoE + DoT + chain + pet hits on every dummy register only on room " + src + " (others 0)", after[src - 1] - before[src - 1] > 0 && others.every((d) => d === 0), { before, after });
  }
  // walls between rooms are solid (2 tiles), doorways only to the corridor
  const mp = await D("map");
  const wallCols = [[15, 16], [30, 31], [45, 46]];
  let solid = true;
  for (const [a, b] of wallCols) for (let y = 37; y <= 61; y++) for (let x = a; x <= b; x++) if (mp[y + 1][x + 4] !== "#") solid = false;
  rec("2-tile solid walls separate the four rooms", solid, null);
}

// ---------- dummies never die / no loot / no XP / no portals ----------
const st0 = await D("stats");
for (const z of [1, 2, 3, 4]) {
  await D("hurt", z, 0, 1e15);
  await D("killTry", z, 0);
}
await D("tick");
const dm2 = await D("dummies");
const st1 = await D("stats");
rec("massive hits + kill attempts: all 14 dummies still present and at full HP/shields", dm2.length === 14 && dm2.every((d) => d.hp === d.mhp && d.hp > 0), dm2.map((d) => [d.z, d.hp, d.mhp]));
rec("no kill credit, XP, gold or drops from dummies", st1.kills === st0.kills && st1.xp === st0.xp && st1.gold === st0.gold && st1.drops === st0.drops && st1.lvl === st0.lvl, { before: st0, after: st1 });
rec("no portal spawned by dummy 'deaths'", JSON.stringify(st1.portal) === JSON.stringify(st0.portal), { before: st0.portal, after: st1.portal });
rec("boss dummies' overshields refilled after the hits", dm2.filter((d) => d.z === 4).every((d) => d.ovn === 3), dm2.filter((d) => d.z === 4).map((d) => d.ovn));

rec("no page errors", errs.length === 0, errs);
await browser.close(); server.close();
const fail = res.filter((x) => !x).length;
console.log((fail ? "FAILED " : "OK ") + (res.length - fail) + "/" + res.length);
process.exit(fail ? 1 : 0);
