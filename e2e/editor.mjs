// Test of the editor with the real library and FFmpeg, in a browser without a window.
// Usage: npm run build && npm run e2e:editor
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { makeFilm } from "./film.mjs";

const PORT = 5175, WORK = resolve("e2e/output", `editor-${Date.now()}`), SETS = resolve(WORK, "library"), CHOSEN = resolve(WORK, "chosen.txt");
mkdirSync(WORK, { recursive: true });
const began = performance.now();
const step = (text) => console.log(`${((performance.now() - began) / 1000).toFixed(1).padStart(5)}s  ${text}`);
const errors = [];

makeFilm(resolve(WORK, "Film testowy.mp4"), 60, 440);
// Typical for downloaded films: a browser cannot play this sound.
makeFilm(resolve(WORK, "film.mkv"), 20, 440, ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "ac3"]);
execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-f", "lavfi", "-i", "sine=d=30", resolve(WORK, "piosenka.mp3")]);
const choose = (name) => writeFileSync(CHOSEN, resolve(WORK, name));

const server = spawn("dotnet", ["run", "e2e/library-server.cs", String(PORT), SETS, "apps/gm/dist", CHOSEN], { stdio: ["ignore", "pipe", "pipe"] });
let browser;
try {
  await new Promise((ready, failed) => {
    let log = "";
    for (const stream of [server.stdout, server.stderr]) stream.on("data", (d) => { log += d; if (log.includes("ready")) ready(); });
    server.on("exit", () => failed(new Error(`The server did not start\n${log}`)));
  });
  browser = await chromium.launch({ channel: "msedge" });
  const gm = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  gm.setDefaultTimeout(15_000);
  gm.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  gm.on("pageerror", (e) => errors.push(e.message));
  const button = (name, within = gm) => within.getByRole("button", { name, exact: true });
  const dialog = gm.getByRole("dialog"), start = gm.getByLabel("Początek fragmentu"), end = gm.getByLabel("Koniec fragmentu");
  const range = async () => [Number(await start.getAttribute("aria-valuenow")), Number(await end.getAttribute("aria-valuenow"))];
  const near = async (expected, text) => { const r = await range(); assert.ok(r.every((v, i) => Math.abs(v - expected[i]) < 0.15), `${text}: ${r}`); };
  const seek = (seconds) => gm.getByLabel("Pozycja w pliku").fill(String(seconds));
  const saved = () => gm.getByText("Zapisano").waitFor();
  const library = () => gm.evaluate(async () => (await (await fetch("/api/sets/Filmy")).json()).questions);
  step("server is up");

  await gm.goto(`http://localhost:${PORT}`);
  await button("Nowy zestaw").click();
  await gm.getByLabel("Nazwa zestawu").fill("Filmy");
  await button("Utwórz").click();
  choose("Film testowy.mp4");
  await button("Wybierz film lub dźwięk").click();
  await gm.waitForFunction(() => document.querySelector("dialog video")?.readyState >= 2);
  await near([0, 10], "initial fragment");
  await seek(40);
  await button("Początek tutaj").click();
  await near([40, 50], "the start past the end keeps the length");
  await seek(45);
  await button("Koniec tutaj").click();
  await near([40, 45], "end");

  // The visible part is 15 s long around the fragment: 35-50 s.
  const bar = await gm.locator(".timeline").boundingBox();
  const at = (seconds) => [bar.x + ((seconds - 35) / 15) * bar.width, bar.y + bar.height / 2];
  await gm.mouse.move(...at(45));
  await gm.mouse.down();
  await gm.mouse.move(...at(43), { steps: 8 });
  await gm.mouse.up();
  await near([40, 43], "dragging the end");
  await start.press("ArrowRight");
  await near([40.1, 43], "keyboard");
  await button("Odtwórz fragment").click();
  await gm.waitForFunction(() => { const v = document.querySelector("dialog video"); return v.paused && v.currentTime > 42.9; });
  assert.ok((await gm.locator("dialog video").evaluate((v) => v.currentTime)) < 43.3, "playing stops at the end of the fragment");

  await gm.getByLabel("Odpowiedź to ten sam fragment").uncheck();
  await seek(43);
  await button("Początek tutaj").click();
  await seek(47);
  await button("Koniec tutaj").click();
  await near([43, 47], "answer fragment");
  await gm.screenshot({ path: "e2e/output/clip-editor.png" });
  await button("Zapisz fragmenty").click();
  await dialog.waitFor({ state: "detached" });
  const durations = () => gm.waitForFunction(() => { const m = [...document.querySelectorAll(".clip-preview :is(video, audio)")]; return m.length && m.every((v) => v.duration > 0) && m.map((v) => v.duration); }).then((h) => h.jsonValue());
  const lengths = await durations();
  assert.ok(Math.abs(lengths[0] - 2.9) < 0.15 && Math.abs(lengths[1] - 4) < 0.15, `lengths: ${lengths}`);
  await gm.getByLabel("Treść pytania").fill("Co to za film?");
  await gm.getByLabel("Odpowiedź", { exact: true }).fill("Testowy");
  await saved();
  await gm.screenshot({ path: "e2e/output/clip-question.png" });
  step("fragments of a film chosen and cut");

  const before = (await library())[0].clip;
  await button("Zmień fragmenty").click();
  await gm.waitForFunction(() => document.querySelector("dialog video")?.readyState >= 2);
  await near([40.1, 43], "the previous fragment is restored");
  await end.press("Shift+ArrowRight");
  await button("Zapisz fragmenty").click();
  await dialog.waitFor({ state: "detached" });
  await saved();
  const after = (await library())[0].clip;
  assert.notEqual(after.question.file, before.question.file);
  assert.equal(after.answer.file, before.answer.file, "an unchanged fragment is not cut again");
  step("fragments can be changed later");

  await button("Dodaj pytanie").click();
  choose("film.mkv");
  await button("Wybierz film lub dźwięk").click();
  await gm.waitForFunction(() => document.querySelector("dialog video")?.readyState >= 2);
  await button("Zapisz fragmenty").click();
  await dialog.waitFor({ state: "detached" });
  assert.ok(Math.abs((await durations())[0] - 10) < 0.2);
  step("a format unknown to browsers is converted");

  await button("Dodaj pytanie").click();
  choose("piosenka.mp3");
  await button("Wybierz film lub dźwięk").click();
  await gm.waitForFunction(() => document.querySelector("dialog video")?.readyState >= 2);
  await gm.screenshot({ path: "e2e/output/sound-editor.png" });
  await button("Zapisz fragmenty").click();
  await gm.locator(".clip-preview audio").waitFor();
  await gm.getByText("ten sam fragment").waitFor();
  await saved();
  const questions = await library();
  assert.deepEqual(questions.map((q) => q.type), ["video", "video", "audio"]);
  assert.equal(questions[2].clip.answer.file, questions[2].clip.question.file);
  step("a fragment of a recording cut");
  assert.deepEqual(errors, []);

  await button("Dodaj pytanie").click();
  writeFileSync(resolve(WORK, "tekst.mp4"), "not a film");
  choose("tekst.mp4");
  await button("Wybierz film lub dźwięk").click();
  await gm.getByText("Nie można odczytać tego pliku").waitFor();
  step("a wrong file is reported");

  // Dragging the selection of a photo must stay smooth.
  await browser.newPage({ viewport: { width: 1600, height: 1000 } }).then(async (p) => {
    await p.setContent(`<style>body{margin:0}</style>${readFileSync("e2e/fixtures/lighthouse.svg", "utf8")}`);
    await p.screenshot({ path: `${WORK}/photo.png` });
  });
  await gm.locator("input[type=file]").setInputFiles(`${WORK}/photo.png`);
  await gm.waitForFunction(() => document.querySelector(".crop-box img")?.naturalWidth > 0);
  const box = await gm.locator(".crop-box").boundingBox();
  let saves = 0;
  gm.on("request", (r) => { if (r.method() === "PUT") saves++; });
  await gm.evaluate(() => { window.frames_ = []; let last = performance.now(); requestAnimationFrame(function f(t) { window.frames_.push(t - last); last = t; requestAnimationFrame(f); }); });
  await gm.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await gm.mouse.down();
  await gm.waitForTimeout(450); // Long enough for a save to begin.
  for (let i = 0; i < 150; i++) await gm.mouse.move(box.x + box.width / 2 + Math.sin(i / 8) * 80, box.y + box.height / 2 + Math.cos(i / 8) * 60);
  await gm.mouse.up();
  const slow = await gm.evaluate(() => window.frames_.slice(5).sort((a, b) => a - b).at(-3));
  console.log(`       dragging: ${saves} saves, slowest frames about ${slow.toFixed(0)} ms`);
  assert.ok(saves <= 4, `${saves} saves while dragging`);
  assert.deepEqual(readdirSync(resolve(WORK, "temp")), [], "temporary files are gone");
  console.log("PASSED");
} catch (error) { console.error("FAILED", error, errors); process.exitCode = 1; }
finally {
  await browser?.close();
  if (server.exitCode === null) try { execFileSync("taskkill", ["/pid", String(server.pid), "/t", "/f"], { stdio: "ignore" }); } catch { /* already gone */ }
  process.exit();
}
