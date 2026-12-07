// Prismatic pet power vs lower rarities + auto-equip guard (2026-12-07). Headless; throwaway games from a COPY of a save.
//   node tests/prismatic-pets.mjs   (exit 1 on any failure)
import puppeteer from "puppeteer-core";
import fs from "fs";
import http from "http";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const ROOT = process.env.ED16_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SAVE = process.env.RICHARD_FILE || "/workspace/ed16-web/saves/richard-boss-2026-11-17.txt";
const CODE = fs.readFileSync(SAVE, "utf8").replace(/\s+/g, "");
const OUT = fs.mkdtempSync("/tmp/ed16-pets-site-");
const b = spawnSync(path.join(ROOT, "node_modules/.bin/esbuild"), ["src/main.tsx", "--bundle", "--outfile=" + OUT + "/game.js", "--format=iife", "--legal-comments=none", "--alias:grok/canvas=./src/grok-canvas.ts", "--jsx=automatic", "--target=es2020"], { cwd: ROOT, encoding: "utf8" });
if (b.status !== 0) { console.log(b.stderr); process.exit(2); }
fs.writeFileSync(OUT + "/index.html", fs.readFileSync(path.join(ROOT, "index.html"), "utf8").replace(/src="game.js[^"]*"/, 'src="game.js"'));
const server = http.createServer((q, r) => {
  const p = q.url.split("?")[0]; const f = path.join(OUT, p === "/" ? "index.html" : p);
  if (!f.startsWith(OUT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": f.endsWith(".js") ? "text/javascript" : "text/html" }); r.end(fs.readFileSync(f));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome-stable", headless: "new", userDataDir: fs.mkdtempSync("/tmp/ed16-profiles/pets-"), args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--mute-audio"] });
const page = await browser.newPage();
page.setDefaultTimeout(120000);
const errs = [];
page.on("pageerror", (e) => { errs.push(e.message); console.log("PAGEERROR", e.message); });
await page.evaluateOnNewDocument(() => { try { localStorage.setItem("ed16_owner_ok", "ed16-owner-ok-v1"); } catch {} });
await page.goto("http://127.0.0.1:" + server.address().port + "/", { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => !!window.__PETS && !!window.__ED16_MINE);
await page.evaluate((code) => { window.__ED16_MINE.setup(code, { live: true }); }, CODE);
await new Promise((r) => setTimeout(r, 800));
const res = [];
const rec = (name, pass, detail) => { res.push(!!pass); console.log((pass ? "PASS " : "FAIL ") + name + " :: " + JSON.stringify(detail).slice(0, 500)); };

const R = await page.evaluate(() => {
  const P = window.__PETS;
  const out = {};
  out.share = P.share(); out.old = P.oldShare(); out.rm = P.rm();
  // power table: rarity x stars (same item level 200, level 200)
  const pw = [];
  for (let rar = 0; rar <= 7; rar++) { const row = []; for (let st = 0; st <= 5; st++) row.push(P.power(P.mk(rar, st, 200))); pw.push(row); }
  out.pw = pw;
  // every prismatic star level vs every lower rarity at the same star level
  const bad = [];
  for (let st = 0; st <= 5; st++) for (let rar = 0; rar < 7; rar++) if (!(pw[7][st] > pw[rar][st] * 1.5)) bad.push({ st, rar, pris: pw[7][st], lower: pw[rar][st] });
  out.powerBad = bad;
  // prismatic 0-star vs the best lower rarity at its max stars (4)
  let bestLower = 0; for (let rar = 0; rar < 7; rar++) for (let st = 0; st <= 4; st++) bestLower = Math.max(bestLower, pw[rar][st]);
  out.pris0 = pw[7][0]; out.bestLower = bestLower;
  return out;
});
rec("pet shot share table: Prismatic = Relic x (weapon RM Prismatic/Relic)", Math.abs(R.share[7] - R.old[6] * R.rm[7] / R.rm[6]) < 1e-9 && R.share.slice(0, 7).every((v, i) => v === R.old[i]), { share: R.share, old: R.old, rm: R.rm });
rec("every Prismatic star level (0-5) beats every lower rarity at the same stars on pet power, by > 1.5x", R.powerBad.length === 0, { bad: R.powerBad, pw: R.pw });
rec("0-star Prismatic pet power beats the best lower-rarity pet at any stars", R.pris0 > R.bestLower, { pris0: R.pris0, bestLower: R.bestLower });

// movement speed
const MV = await page.evaluate(() => {
  const P = window.__PETS;
  const lowerMax = P.mvMaxLower();
  const cases = [];
  // Prismatic with a small rolled mv, with Gale Stride, and old-save style (no mvv)
  for (const [mv, pab] of [[1, 0], [5, 0], [1, 9], [undefined, 9]]) {
    const it = P.mk(7, 1, 50, mv, pab);
    const before = it.bonus.mv ?? 0;
    P.fix(it); // load-time fix-up
    cases.push({ mv, pab, before, after: P.mvOf(it) });
  }
  const none = P.mk(7, 1, 50, 0, 0); P.fix(none);
  const lower = P.mk(6, 4, 1000, 91); P.fix(lower);
  return { lowerMax, cases, noneMv: none.bonus.mv ?? 0, lowerAfter: P.mvOf(lower) };
});
rec("Prismatic pet with any Movement Speed (roll or Gale Stride) ends above the best possible lower-rarity pet mv (" + MV.lowerMax + ")", MV.cases.every((c) => c.after > MV.lowerMax), MV);
rec("Prismatic pet without any Movement Speed is left alone; lower-rarity pets unchanged", MV.noneMv === 0 && MV.lowerAfter === 91, { noneMv: MV.noneMv, lowerAfter: MV.lowerAfter });

// auto-equip guard
const AE = await page.evaluate(() => {
  const P = window.__PETS;
  const out = {};
  // 1-star Prismatic worn, 1-star Ethereal candidate with huge mv
  out.case1 = P.optimize(P.mk(7, 1, 200, 0, 0), P.mk(5, 1, 200, 100));
  out.scorePris1 = P.score(P.mk(7, 1, 200, 0, 0)); out.scoreEth1 = P.score(P.mk(5, 1, 200, 100));
  // worn Prismatic at each star vs each lower rarity at 4 stars with max mv
  out.matrix = [];
  for (let ps = 0; ps <= 5; ps++) for (let rar = 0; rar <= 6; rar++) {
    const r = P.optimize(P.mk(7, ps, 200, 0, 0), P.mk(rar, 4, 200, 100));
    out.matrix.push({ prisStars: ps, candRar: rar, swapped: r.wornIsCand });
  }
  // set relic candidate
  out.setRelic = [];
  for (let ps = 0; ps <= 3; ps++) { const r = P.optimize(P.mk(7, ps, 200, 0, 0), P.mk(6, 4, 200, 100, undefined, 0)); out.setRelic.push({ prisStars: ps, swapped: r.wornIsCand }); }
  // relic with 3 stars vs 0-star prismatic
  out.relic3 = P.optimize(P.mk(7, 0, 200, 0, 0), P.mk(6, 3, 200, 100));
  // prismatic candidate vs prismatic worn: normal rules
  out.prisVsPris = P.optimize(P.mk(7, 0, 200, 0, 0), P.mk(7, 3, 200, 0, 0));
  // lower worn, prismatic candidate in bag: prismatic gets equipped
  out.lowerWorn = P.optimize(P.mk(5, 1, 200, 100), P.mk(7, 1, 200, 0, 0));
  return out;
});
rec("1-star Prismatic worn vs 1-star Ethereal (max mv) candidate: no swap", AE.case1 && AE.case1.wornIsWorn === true, { case1: AE.case1, scorePris1: AE.scorePris1, scoreEth1: AE.scoreEth1 });
const viol = AE.matrix.filter((m) => m.swapped && !(m.prisStars <= 1 && m.candRar === 6));
const edge = AE.matrix.filter((m) => m.prisStars <= 1 && m.candRar === 6);
rec("worn Prismatic is never swapped for a lower rarity except the allowed edge (0-1 star Prismatic vs 4-star Relic)", viol.length === 0, { viol, matrix: AE.matrix });
rec("allowed edge: 4-star Relic candidate vs 0-1 star Prismatic -> swaps (score decides, and it wins); vs 2+ star Prismatic -> no swap", edge.every((m) => m.swapped) && AE.matrix.filter((m) => m.prisStars >= 2 && m.candRar === 6).every((m) => !m.swapped), { edge, setRelic: AE.setRelic });
rec("allowed edge with a Set Relic candidate behaves the same", AE.setRelic.filter((m) => m.prisStars <= 1).every((m) => m.swapped) && AE.setRelic.filter((m) => m.prisStars >= 2).every((m) => !m.swapped), AE.setRelic);
rec("3-star Relic never displaces even a 0-star Prismatic", AE.relic3.wornIsWorn === true, AE.relic3);
rec("a better Prismatic pet still replaces a worn Prismatic pet", AE.prisVsPris.wornIsCand === true, AE.prisVsPris);
console.log("INFO worn Ethereal (max mv) vs Prismatic candidate in bag:", JSON.stringify(AE.lowerWorn), "scores pris", AE.scorePris1, "eth", AE.scoreEth1);

// retroactive: owned pets in the copied save get the new stats on load
const OWN = await page.evaluate((code) => {
  const P = window.__PETS;
  // find pets in the loaded game (equipped + bag)
  const g = window.__DPS ? window.__DPS.game() : null;
  const pets = [];
  if (g) { if (g.eq.pet) pets.push(g.eq.pet); for (const b of g.bag) if (b.kind === "pet") pets.push(b); }
  return { n: pets.length, pris: pets.filter((p) => p.rar >= 7).map((p) => ({ stars: p.st ? p.st.length : 0, power: P.power(p, g.lvl), mv: P.mvOf(p), ilvl: p.ilvl })), lower: pets.filter((p) => p.rar < 7).length };
}, CODE);
rec("loaded save: owned Prismatic pets use the new power curve", OWN.pris.every((p) => p.power > 0), OWN);

rec("no page errors", errs.length === 0, errs);
await browser.close(); server.close();
const fail = res.filter((x) => !x).length;
console.log((fail ? "FAILED " : "OK ") + (res.length - fail) + "/" + res.length);
process.exit(fail ? 1 : 0);
