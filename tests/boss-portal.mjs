// Boss-death camp portal guarantee (2026-12-06). Headless; no network, no relay, nothing is pushed anywhere.
// Builds the current source into a temp folder, serves it locally and drives the __ED16_SAVE test hooks.
//   node tests/boss-portal.mjs            (exit code 1 if anything fails)
// Bug it guards: richard's d350 boss room had no camp portal after the boss died. Root cause: split children copy the parent's
// `act` flag, so the last boss of a double/triple pack still saw a "living act boss" and never opened the portal or marked the act cleared.
import puppeteer from "puppeteer-core";
import fs from "fs";
import http from "http";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const ROOT = process.env.ED16_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = fs.mkdtempSync("/tmp/ed16-bp-site-");
const b = spawnSync(path.join(ROOT, "node_modules/.bin/esbuild"), ["src/main.tsx", "--bundle", "--outfile=" + OUT + "/game.js", "--format=iife", "--minify", "--legal-comments=none", "--alias:grok/canvas=./src/grok-canvas.ts", "--jsx=automatic", "--target=es2020"], { cwd: ROOT, encoding: "utf8" });
if (b.status !== 0) { console.log(b.stderr); process.exit(2); }
let html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8").replace(/src="game.js[^"]*"/, 'src="game.js"');
fs.writeFileSync(OUT + "/index.html", html);
for (const f of fs.readdirSync(ROOT)) if (/^(manifest\.json|icon-.*\.png)$/.test(f)) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
const server = http.createServer((q, r) => {
  const p = q.url.split("?")[0]; const f = path.join(OUT, p === "/" ? "index.html" : p);
  if (!f.startsWith(OUT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": f.endsWith(".js") ? "text/javascript" : f.endsWith(".html") ? "text/html" : "application/octet-stream" }); r.end(fs.readFileSync(f));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const url = "http://127.0.0.1:" + server.address().port + "/";
const dir = "/tmp/ed16-profiles/bp-" + Date.now();
fs.mkdirSync(dir, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome-stable", headless: "new", userDataDir: dir, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--mute-audio"] });
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
await page.evaluateOnNewDocument(() => { try { localStorage.setItem("ed16_owner_ok", "ed16-owner-ok-v1"); } catch {} });
await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".dc-root");
for (let i = 0; i < 80; i++) { if (await page.evaluate(() => !!(window.__ED16_SAVE && window.__ED16_SAVE.bossRoom))) break; await new Promise((r) => setTimeout(r, 250)); }
const api = (name, ...args) => page.evaluate((n, a) => { const h = window.__ED16_SAVE; if (!h || typeof h[n] !== "function") return { ok: false, error: "no hook " + n }; return h[n](...a); }, name, args);
const res = [];
const rec = (name, pass, detail) => { res.push(!!pass); console.log((pass ? "PASS " : "FAIL ") + name + " :: " + JSON.stringify(detail).slice(0, 300)); };
const good = (k) => !!(k.portal && k.portalGood && k.portalOnFloor && k.portalReachable && k.portalInBounds && k.portal.kind === "camp");

let bad = 0, n = 0, info = null;
for (let i = 0; i < 120; i++) {
  const d = 5 * (1 + (i * 7) % 200);
  await api("bossRoom", d, i % 3 === 0 ? 3 : 1, i % 2 === 0);
  const k = await api("killBossReal", "kill"); n++;
  if (!good(k)) { bad++; info = info || { d, k }; }
}
rec("120 act floors (1 and 3 copies): real kill leaves a reachable camp portal", bad === 0, { n, bad, info });

// the real-world bug: split trait + 3 boss copies, children alive when the last copy dies
await api("bossRoom", 350, 3, true); await api("stage", "forceSplit");
let k;
for (let i = 1; i <= 3; i++) k = await api("killOneBoss");
rec("x3 pack, split children alive: last boss copy opens the portal", good(k) && k.actCleared >= 350 && k.children > 0, { portal: k.portal, cleared: k.actCleared, kids: k.children });
k = await api("killChildren");
rec("killing the leftover split children keeps the portal", good(k), { portal: k.portal });
await api("bossRoom", 350, 3, true); await api("stage", "forceSplit");
for (let i = 1; i <= 3; i++) k = await api("killOneBoss");
await api("stage", "dropPortal");
k = await api("tickSafety", 2);
rec("portal lost after the fight: per-tick net restores it", good(k), { portal: k.portal });

await api("bossRoom", 350, 1, true); await api("stage", "forceSplit");
k = await api("killOneBoss");
rec("single split boss: portal opens", good(k), { portal: k.portal });

await api("bossRoom", 350, 1, true);
k = await api("killBossReal", "silent"); k = await api("tickSafety", 2);
rec("boss dies without the kill handler (DoT/pet): net opens portal + marks act cleared", good(k) && k.actCleared >= 350, { portal: k.portal, cleared: k.actCleared });

for (const [stage, label] of [["wallCampSpot", "camp spot is a wall"], ["dropCampSpot", "no camp spot recorded"]]) {
  await api("bossRoom", 350, 1, true); await api("stage", stage);
  k = await api("killBossReal", "kill");
  rec(label + ": portal still spawns reachable", good(k), { portal: k.portal });
}
for (const [stage, label] of [["dropPortal", "portal missing"], ["wallPortal", "portal inside a wall"], ["movePortalOffMap", "portal off the map"]]) {
  await api("bossRoom", 350, 1, true); await api("killBossReal", "kill"); await api("stage", stage);
  k = await api("tickSafety", 1);
  rec(label + " after a kill: per-tick net re-places it", good(k), { portal: k.portal });
}
await api("bossRoom", 350, 1, true); await api("killBossReal", "kill");
let code = await page.evaluate(() => window.__ED16_SAVE.code());
await page.evaluate((c) => window.__ED16_SAVE.reload(c), code);
k = await api("portalReport");
rec("save + reload after the kill keeps the portal", good(k), { portal: k.portal });
await api("bossRoom", 350, 1, true); await api("killBossReal", "kill"); await api("stage", "dropPortal");
code = await page.evaluate(() => window.__ED16_SAVE.code());
await page.evaluate((c) => window.__ED16_SAVE.reload(c), code);
k = await api("portalReport");
rec("older save of a cleared act with no portal: heals on load", good(k), { portal: k.portal });

// richard's real stuck-state save, if it is on this box (optional)
const rs = process.env.ED16_P1_SAVE || "/workspace/ed16-boss-fix/p1-001796583306199-282d40ed.txt";
if (fs.existsSync(rs)) {
  const raw = fs.readFileSync(rs, "utf8").replace(/\s+/g, "");
  await api("decode", raw);
  k = await api("killBossReal", "kill");
  rec("richard's newest p1 save (d350): boss kill -> marked camp portal", good(k) && k.canEnterCamp, { portal: k.portal });
}
await browser.close(); server.close(); fs.rmSync(OUT, { recursive: true, force: true });
console.log(JSON.stringify({ passed: res.filter(Boolean).length, total: res.length }));
process.exit(res.every(Boolean) ? 0 : 1);
