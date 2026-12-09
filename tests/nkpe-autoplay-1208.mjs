// Prismatic Eternum found during autoplay (2026-12-08): own chime, autoplay stops, message stays until the player moves. Headless; throwaway games only (GIB_SKIP_SAVE on, nothing saved/pushed).
//   node tests/nkpe-autoplay-1208.mjs   (exit 1 on any failure)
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



const NK = (n, ...a) => (page) => page.evaluate((n, a) => { const h = window.__ED16_NK; if (!h || typeof h[n] !== "function") return { ok: false, error: "no hook " + n }; return h[n](...a); }, n, a);
const same = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];
async function phaseMode(mode) {
  const name = mode === 2 ? "Exploration" : "Speedrun";
  const { browser, page, A, errs } = await open("pe" + mode);
  await A("mk", 8, 1, {});
  await sleep(500);
  await NK("sfxSpy")(page);
  await A("set", mode);
  await sleep(2500);
  const s0 = await A("state");
  rec(name + ": autoplay is running before the drop", s0.ok && s0.mode === mode && !s0.nkpe, { mode: s0.mode, state: s0.state });
  const sc = await A("nkScatter", [7], 8);
  await sleep(400);
  const s1 = await A("state");
  const log1 = await NK("sfxLog")(page);
  rec(name + ": Prismatic drop stops autoplay at once and raises the message", sc.ok && s1.mode === 0 && s1.nkpe === true && s1.store === "0", { placed: sc.placed, mode: s1.mode, nkpe: s1.nkpe, store: s1.store });
  rec(name + ": plays the new chime (nkPrisFound), not the old necklace drop sound (nkChime)", log1.includes("nkPrisFound") && !log1.some((x) => x.startsWith("nkChime")), log1);
  await sleep(4500);
  const s2 = await A("state");
  rec(name + ": hero does not move on its own and message persists for 4.5 s", s2.mode === 0 && s2.nkpe === true && same(s1.hero, s2.hero) && s2.nkGround.includes(7), { h1: s1.hero, h2: s2.hero, nkpe: s2.nkpe, ground: s2.nkGround });
  await page.screenshot({ path: "/tmp/ed16-nkpe-" + mode + ".png" });
  const sset = await A("set", 1); const s3 = await A("state");
  rec(name + ": AUTO cannot be turned back on while the message is up", s3.mode === 0 && s3.nkpe === true, { mode: s3.mode, nkpe: s3.nkpe });
  await page.keyboard.press("."); await sleep(300);
  const s4 = await A("state");
  rec(name + ": waiting in place (not a movement) does not clear it", s4.nkpe === true && s4.mode === 0, { nkpe: s4.nkpe });
  await page.keyboard.press("ArrowRight"); await sleep(400);
  const s5 = await A("state");
  rec(name + ": a movement key clears the message", s5.nkpe === false && s5.mode === 0, { nkpe: s5.nkpe, mode: s5.mode });
  await sleep(2500);
  const s6 = await A("state");
  rec(name + ": normal play resumes (autoplay stays off, hero obeys the player)", s6.mode === 0 && s6.nkpe === false, { mode: s6.mode, hero: s6.hero });
  await A("set", mode); const s7 = await A("state");
  rec(name + ": AUTO can be turned on again after the message cleared", s7.mode === mode, { mode: s7.mode });
  rec("no page errors (" + name + " Prismatic)", errs.length === 0, errs.slice(0, 3));
  await A("set", 0); await browser.close();
}
async function phaseOthers() {
  const { browser, page, A, errs } = await open("peo");
  await A("mk", 8, 1, {});
  await sleep(500);
  await NK("sfxSpy")(page);
  // manual play: behaves exactly as before
  await A("nkScatter", [7], 8); await sleep(300);
  let s = await A("state"); let log = await NK("sfxLog")(page);
  rec("manual play: Prismatic drop shows no autoplay message and keeps the old nkChime", s.mode === 0 && s.nkpe === false && log.includes("nkChime:7") && !log.includes("nkPrisFound"), { nkpe: s.nkpe, log });
  // a regular necklace dropping during autoplay does not stop it
  await A("mk", 8, 1, {}); await sleep(500); await NK("sfxSpy")(page);
  await A("set", 1); await sleep(1500);
  await A("nkScatter", [0], 8); await sleep(400);
  s = await A("state"); log = await NK("sfxLog")(page);
  rec("autoplay: a regular necklace drop does not stop autoplay or raise the message", s.mode === 1 && s.nkpe === false && log.some((x) => x.startsWith("nkChime:0")) && !log.includes("nkPrisFound"), { mode: s.mode, nkpe: s.nkpe, log });
  // on-screen joystick clears the message
  await A("set", 2); await sleep(1500);
  await A("nkScatter", [7], 8); await sleep(400);
  s = await A("state");
  const st = await page.$(".dc-stick"); const bb = st && await st.boundingBox();
  if (bb) { await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down(); await page.mouse.move(bb.x + bb.width * 0.92, bb.y + bb.height / 2, { steps: 4 }); await sleep(300); await page.mouse.up(); }
  await sleep(300);
  const s2 = await A("state");
  rec("on-screen joystick push clears the message", !!bb && s.nkpe === true && s2.nkpe === false && s2.mode === 0, { before: s.nkpe, after: s2.nkpe, bb: !!bb });
  rec("no page errors (others)", errs.length === 0, errs.slice(0, 3));
  await A("set", 0); await browser.close();
}
await Promise.all([phaseMode(1), phaseMode(2), phaseOthers()]);
server.close();
const fails = res.filter((x) => !x).length;
console.log("\n" + (res.length - fails) + "/" + res.length + " passed");
process.exit(fails ? 1 : 0);
