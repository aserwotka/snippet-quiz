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
  const gm = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  gm.setDefaultTimeout(15_000);
  gm.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  gm.on("pageerror", (e) => errors.push(e.message));
  const button = (name, within = gm) => within.getByRole("button", { name, exact: true });
  const dialog = gm.getByRole("dialog"), question = gm.locator(".fragment-row.question"), answer = gm.locator(".fragment-row.answer");
  const start = (row) => row.getByLabel("Początek fragmentu"), end = (row) => row.getByLabel("Koniec fragmentu");
  const near = async (row, expected, text) => { const r = await Promise.all([start(row), end(row)].map(async (h) => Number(await h.getAttribute("aria-valuenow")))); assert.ok(r.every((v, i) => Math.abs(v - expected[i]) < 0.15), `${text}: ${r}`); };
  const seek = (seconds) => gm.getByLabel("Pozycja w pliku").fill(String(seconds));
  const saved = async () => {
    await gm.waitForFunction(() => !document.documentElement.dataset.cutting && !document.documentElement.dataset.unsaved);
    await gm.getByText("Zapisano").waitFor();
  };
  const library = () => gm.evaluate(async () => (await (await fetch("/api/sets/Filmy")).json()).questions);
  step("server is up");

  await gm.goto(`http://localhost:${PORT}`);
  const uniform = async (on) => { await button("Punktacja").click(); await gm.getByLabel("Jednakowa punktacja").setChecked(on); await button("Gotowe").click(); };
  await uniform(false);
  await button("Nowy zestaw").click();
  await gm.getByLabel("Nazwa zestawu").fill("Filmy");
  await button("Utwórz").click();
  choose("Film testowy.mp4");
  await button("Wybierz film lub dźwięk").click();
  await gm.waitForFunction(() => document.querySelector("dialog video")?.readyState >= 2);
  await near(question, [0, 10], "initial fragment");
  await seek(40);
  await button("Początek tutaj", question).click();
  await near(question, [40, 50], "the start past the end keeps the length");
  await seek(45);
  await button("Koniec tutaj", question).click();
  await near(question, [40, 45], "end");

  // The visible part is 15 s long around the fragment: 35-50 s.
  const bar = await question.locator(".timeline").boundingBox();
  const at = (seconds) => [bar.x + ((seconds - 35) / 15) * bar.width, bar.y + bar.height / 2];
  await gm.mouse.move(...at(45));
  await gm.mouse.down();
  await gm.mouse.move(...at(43), { steps: 8 });
  await gm.mouse.up();
  await near(question, [40, 43], "dragging the end");
  await start(question).press("ArrowRight");
  await near(question, [40.1, 43], "keyboard");
  await button("Odtwórz fragment", question).click();
  await gm.waitForFunction(() => { const v = document.querySelector("dialog video"); return v.paused && v.currentTime > 42.9; });
  assert.ok((await gm.locator("dialog video").evaluate((v) => v.currentTime)) < 43.3, "playing stops at the end of the fragment");

  // Dragging must not flood the player with seeks.
  const slider = await gm.getByLabel("Pozycja w pliku").boundingBox();
  const seeks = await gm.evaluateHandle(() => { const c = { asked: 0, aborted: 0 }, v = document.querySelector("dialog video"); v.addEventListener("seeking", () => c.asked++); return c; });
  await gm.mouse.move(slider.x + 10, slider.y + slider.height / 2);
  await gm.mouse.down();
  for (let i = 1; i <= 300; i++) await gm.mouse.move(slider.x + 10 + (slider.width - 20) * Math.abs(Math.sin(i / 40)), slider.y + slider.height / 2);
  await gm.mouse.up();
  await gm.waitForFunction(() => { const v = document.querySelector("dialog video"), s = document.querySelector(".clip-seek input"); return !v.seeking && Math.abs(v.currentTime - Number(s.value)) < 0.1; });
  console.log(`       300 moves of the mouse, ${(await seeks.jsonValue()).asked} seeks; the film stops where the mouse did`);

  // A broken read: the editor stays open, at the same place and with the same fragment.
  await seek(30);
  await gm.waitForFunction(() => { const v = document.querySelector("dialog video"); return !v.seeking && Math.abs(v.currentTime - 30) < 0.1; });
  await gm.evaluate(() => {
    const v = document.querySelector("dialog video"), src = v.src;
    window.failures = 0;
    v.addEventListener("error", () => { window.failures++; v.src = src; }, { once: true });
    v.src = URL.createObjectURL(new Blob(["damaged"]));
  });
  await gm.waitForFunction(() => { const v = document.querySelector("dialog video"); return window.failures === 1 && v?.readyState >= 2 && !v.error && Math.abs(v.currentTime - 30) < 0.1; });
  await near(question, [40.1, 43], "the fragment survives an error of the player");
  step("the editor recovers from an error of the player");

  await gm.getByLabel("Odpowiedź to ten sam fragment").uncheck();
  await seek(43);
  await button("Początek tutaj", answer).click();
  await seek(47);
  await button("Koniec tutaj", answer).click();
  await near(answer, [43, 47], "answer fragment");
  assert.ok(await dialog.evaluate((d) => d.scrollHeight <= d.clientHeight), "the dialog fits in the window");
  await gm.screenshot({ path: "e2e/output/clip-editor.png" });
  await button("Zapisz fragmenty").click();
  await dialog.waitFor({ state: "detached" });
  const durations = () => gm.waitForFunction(() => { const m = [...document.querySelectorAll(".clip-preview :is(video, audio)")]; return m.length && m.every((v) => v.duration > 0) && m.map((v) => v.duration); }).then((h) => h.jsonValue());
  const lengths = await durations();
  assert.ok(Math.abs(lengths[0] - 2.9) < 0.15 && Math.abs(lengths[1] - 4) < 0.15, `lengths: ${lengths}`);
  await gm.getByLabel("Treść pytania").fill("Co to za film?");
  await gm.getByLabel("Odpowiedź", { exact: true }).fill("Testowy");
  assert.ok(await gm.locator(".clip-marks span").count() === 0);
  await saved();
  await gm.screenshot({ path: "e2e/output/clip-question.png" });
  step("fragments of a film chosen and cut");

  const before = (await library())[0].clip;
  await button("Zmień fragmenty").click();
  await gm.waitForFunction(() => document.querySelector("dialog video")?.readyState >= 2);
  await near(question, [40.1, 43], "the previous fragment is restored");
  await end(question).press("Shift+ArrowRight");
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
  // Slowed down, to see that other questions can be edited meanwhile.
  await gm.route("**/clips", async (route) => { await new Promise((done) => setTimeout(done, 1500)); await route.continue(); });
  await button("Zapisz fragmenty").click();
  await dialog.waitFor({ state: "detached" });
  await gm.locator("nav li").nth(1).getByText("wycinanie…").waitFor();
  await gm.locator("nav li button").first().click();
  await gm.getByLabel("Nazwa pytania").fill("Zmienione podczas wycinania");
  assert.equal((await library())[1]?.clip ?? null, null, "still cutting");
  await gm.screenshot({ path: "e2e/output/background-cutting.png" });
  await saved();
  assert.equal((await library())[0].name, "Zmienione podczas wycinania");
  assert.ok((await library())[1].clip);
  await gm.locator("nav li button").nth(1).click();
  // Leaving the editor waits for the fragments.
  await button("Zmień fragmenty").click();
  await gm.waitForFunction(() => document.querySelector("dialog video")?.readyState >= 2);
  await end(question).press("ArrowLeft");
  await button("Zapisz fragmenty").click();
  await button("Wróć do zestawów").click();
  await button("Kończę wycinanie…").waitFor();
  await button("Edytuj").click();
  await gm.unroute("**/clips");
  await gm.locator("nav li button").nth(1).click();
  assert.ok(Math.abs((await durations())[0] - 9.9) < 0.1, "the change made just before leaving is kept");
  await button("Zmień fragmenty").click();
  await gm.waitForFunction(() => document.querySelector("dialog video")?.readyState >= 2);
  await end(question).press("ArrowRight");
  await button("Zapisz fragmenty").click();
  await saved();
  step("fragments are cut in the background");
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
  await gm.evaluate((path) => {
    const listeners = new Set();
    window.chrome = { ...window.chrome, webview: {
      addEventListener: (_, l) => listeners.add(l), removeEventListener: (_, l) => listeners.delete(l),
      postMessageWithAdditionalObjects: (request) => setTimeout(() => listeners.forEach((l) => l({ data: { request, path } }))),
    } };
    const data = new DataTransfer();
    data.items.add(new File(["x"], "piosenka.mp3", { type: "audio/mpeg" }));
    document.querySelector(".editor main").dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  }, resolve(WORK, "piosenka.mp3"));
  await dialog.getByText("piosenka.mp3").waitFor();
  await button("Anuluj").click();
  step("a recording can be dropped");

  writeFileSync(resolve(WORK, "tekst.mp4"), "not a film");
  choose("tekst.mp4");
  await button("Wybierz film lub dźwięk").click();
  await gm.getByText("Nie można odczytać tego pliku").waitFor();
  step("a wrong file is reported");

  await gm.getByLabel("Głosowanie").check();
  assert.equal(await gm.getByLabel("Punkty za kolejne").inputValue(), "10, 5, 3, 2, 1, 0");
  await gm.getByText("Do dokończenia: treść pytania, wszystkie odpowiedzi").waitFor();
  await gm.getByLabel("Treść pytania").fill("Ile to 2 + 2?");
  await gm.getByLabel("Poprawna odpowiedź").fill("4");
  await gm.getByLabel("Błędna odpowiedź 1", { exact: true }).fill("3");
  await gm.getByLabel("Błędna odpowiedź 2", { exact: true }).fill(" 4 ");
  await gm.getByLabel("Usuń błędną odpowiedź 3").click();
  await gm.getByText("dwie są takie same").waitFor();
  await gm.getByLabel("Błędna odpowiedź 2", { exact: true }).fill("5");
  await gm.getByText("Do dokończenia").waitFor({ state: "detached" });
  await gm.getByLabel("Limit czasu").fill("45");
  await gm.getByLabel("Punkty za kolejne").fill("5 -");
  await gm.getByLabel("Punkty za kolejne").fill("5-3-x");
  await gm.getByText("Wpisz od 1 do 8 liczb").waitFor();
  await gm.getByLabel("Punkty za kolejne").fill("5-3-1");
  await gm.getByLabel("Kto pierwszy").check();
  await gm.getByLabel("Głosowanie").check();
  await gm.screenshot({ path: "e2e/output/choice-editor.png" });
  await saved();
  assert.deepEqual((await library()).at(-1).choice, { wrong: ["3", "5"], timeLimit: 45, points: [5, 3, 1] });
  assert.equal((await gm.evaluate(async () => (await (await fetch("/api/sets")).json())[0])).readyCount, 2, "a question with text only is complete");
  await gm.getByLabel("Poziom zestawu").selectOption("Średni");
  const level = gm.getByLabel("Poziom trudności");
  assert.equal(await level.locator("option").first().textContent(), "Jak zestaw (średni)");
  const listed = gm.locator("nav button.selected small");
  assert.equal(await listed.textContent(), "", "the level of the set is not repeated");
  await level.selectOption("Średni");
  assert.equal(await listed.textContent(), "średni", "a level chosen for the question is shown, also the same as in the set");
  await level.selectOption("Trudny");
  await saved();
  const levels = await gm.evaluate(async () => { const s = await (await fetch("/api/sets/Filmy")).json(); return [s.level, s.questions[0].level, s.questions.at(-1).level]; });
  assert.deepEqual(levels, [2, null, 3]);
  await gm.screenshot({ path: "e2e/output/levels-editor.png" });
  await gm.getByLabel("Bez limitu").check();
  await saved();
  assert.equal((await library()).at(-1).choice.timeLimit, 0);
  step("a multiple choice question created");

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
