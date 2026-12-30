// Test of the Windows application: creates a question set, restarts, exports, imports and plays it.
// Usage: npm run build:desktop && npm run e2e:desktop. Opens windows for a moment.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright-core";
import { makeFilm } from "./film.mjs";

const PORT = 9333, SERVICE = "http://localhost:8787";
// A new folder each time: the user's own sets are never touched.
const WORK = resolve("e2e/output", `desktop-${Date.now()}`), LIBRARY = `${WORK}\\library`;
mkdirSync(WORK, { recursive: true });

const children = [];
const start = (...args) => { const child = spawn(...args); children.push(child); return child; };
const powershell = (...args) => promisify(execFile)("powershell", ["-NoProfile", ...args]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const retry = async (action) => { for (let i = 0; ; i++) { try { return await action(); } catch (e) { if (i > 60) throw e; await sleep(250); } } };
const began = performance.now();
const step = (text) => console.log(`${((performance.now() - began) / 1000).toFixed(1).padStart(5)}s  ${text}`);
const button = (page, name) => page.getByRole("button", { name, exact: true });
const errors = [];

async function launch() {
  // SNIPPET_QUIZ_EXE allows testing another build while the user has the application open.
  const child = start(process.env.SNIPPET_QUIZ_EXE ?? "apps/desktop/bin/Release/net10.0-windows/SnippetQuiz.exe", [], {
    stdio: "ignore", env: { ...process.env, SNIPPET_QUIZ_LIBRARY: LIBRARY, WEBVIEW2_USER_DATA_FOLDER: `${WORK}\\webview`, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` },
  });
  // Attaching before the first navigation would leave Playwright with a page that no longer exists.
  await retry(async () => assert.match(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).text(), /snippet-quiz\.example/));
  const cdp = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const page = await retry(async () => {
    const found = cdp.contexts()[0]?.pages().find((p) => p.url().includes("snippet-quiz.example"));
    assert.ok(found, "the window has no page yet");
    return found;
  });
  page.setDefaultTimeout(10_000);
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  return { child, page };
}

let browser;
try {
  if (!(await fetch(SERVICE).then((r) => r.ok, () => false)))
    start(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "dev", "--port", "8787", "-c", "apps/signaling/wrangler.jsonc"], { stdio: "ignore", env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" } });
  browser = await chromium.launch({ channel: "msedge" });
  const canvas = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 2 });
  await canvas.setContent(`<style>body{margin:0}</style>${readFileSync("e2e/fixtures/lighthouse.svg", "utf8")}`);
  const photo = await canvas.screenshot({ path: `${WORK}/original.png` });

  let { child, page: gm } = await launch();
  await gm.getByText("Nie masz jeszcze żadnych pytań").waitFor();
  await button(gm, "Punktacja").click();
  await gm.getByLabel("Jednakowa punktacja").uncheck();
  await button(gm, "Gotowe").click();
  await button(gm, "Nowy zestaw").click();
  await gm.getByLabel("Nazwa zestawu").fill("Mój pierwszy: quiz");
  await button(gm, "Utwórz").click();
  await gm.locator("input[type=file]").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not a photo") });
  await gm.getByText("Nie można odczytać tego pliku").waitFor();
  errors.length = 0; // The failure above is expected.
  await gm.locator("input[type=file]").setInputFiles(`${WORK}/original.png`);
  const image = gm.locator(".crop-box img");
  await image.waitFor();
  await gm.waitForFunction(() => document.querySelector(".crop-box img").naturalWidth > 0);
  assert.deepEqual(await image.evaluate((i) => [i.naturalWidth, i.naturalHeight]), [1920, 1280], "reduced, with the same proportions");

  const box = await image.boundingBox();
  const drag = async (x1, y1, x2, y2) => {
    await gm.mouse.move(box.x + box.width * x1, box.y + box.height * y1);
    await gm.mouse.down();
    await gm.mouse.move(box.x + box.width * x2, box.y + box.height * y2, { steps: 5 });
    await gm.mouse.up();
  };
  const selection = () => gm.locator(".crop-selection").evaluate((e) => ["left", "top", "width", "height"].map((k) => Math.round(parseFloat(e.style[k]))));
  await drag(0.7, 0.2, 0.9, 0.3);
  assert.deepEqual(await selection(), [70, 20, 20, 10], "drawing");
  await drag(0.8, 0.25, 0.55, 0.45);
  assert.deepEqual(await selection(), [45, 40, 20, 10], "moving");
  await drag(0.648, 0.498, 0.57, 0.56);
  assert.deepEqual(await selection(), [45, 40, 12, 16], "resizing by a corner");
  await gm.mouse.click(box.x + 5, box.y + 5);
  assert.deepEqual(await selection(), [45, 40, 12, 16], "a click keeps the selection");
  step("photo added and a fragment selected");

  await gm.getByLabel("Treść pytania").fill("Co to za budowla?");
  await gm.getByLabel("Punkty").fill("5");
  await gm.getByLabel("Kara za błąd").fill("2");
  await button(gm, "Dodaj pytanie").click();
  await gm.getByLabel("Treść pytania").fill("Drugie");
  await button(gm, "Przesuń wyżej").click();
  await gm.locator("nav li button").nth(1).click();
  await gm.getByLabel("Odpowiedź").fill("Latarnia morska");
  const long = "Pytanie o grę: Counter Strike, wersja z bardzo długą nazwą";
  await gm.getByLabel("Nazwa pytania").fill(long);
  await gm.screenshot({ path: "e2e/output/editor.png" });
  // Closed at once, before the automatic save had a chance to run.
  const exited = new Promise((r) => child.once("exit", r));
  await powershell("-Command", `(Get-Process -Id ${child.pid}).CloseMainWindow()`);
  await Promise.race([exited, sleep(8000).then(() => { throw new Error("The window did not close"); })]);
  ({ child, page: gm } = await launch());
  await gm.getByText("2 pytania, niedokończone: 1").waitFor();
  await button(gm, "Edytuj").click();
  await gm.locator("nav .title").nth(1).waitFor();
  assert.deepEqual(await gm.locator("nav .title").allTextContents(), ["Drugie", long]);
  await gm.locator("nav li button").nth(1).click();
  assert.deepEqual([await gm.getByLabel("Punkty").inputValue(), await gm.getByLabel("Kara za błąd").inputValue(), await selection()], ["5", "2", [45, 40, 12, 16]]);
  const add = button(gm, "Dodaj pytanie");
  for (let i = 0; i < 18; i++) await add.click();
  await gm.waitForFunction(() => document.querySelector("nav ol").scrollTop > 0);
  const visible = (locator) => locator.evaluate((e) => { const r = e.getBoundingClientRect(), l = document.querySelector("nav ol").getBoundingClientRect(); return e.closest("ol") ? r.top >= l.top - 1 && r.bottom <= l.bottom + 1 : r.top >= l.bottom && r.bottom <= innerHeight; });
  assert.ok(await visible(add), "the button stays below the list");
  assert.ok(await visible(gm.locator("nav li").last()), "the new question is scrolled into view");
  await gm.screenshot({ path: "e2e/output/editor-long-list.png" });
  for (let i = 0; i < 18; i++) await button(gm, "Usuń pytanie").click();
  await button(gm, "Wróć do zestawów").click();
  step("everything survived closing right after a change");

  const dialog = (title, path) => powershell("-ExecutionPolicy", "Bypass", "-File", "e2e/file-dialog.ps1", String(child.pid), title, path);
  // The rest of the film editor is covered by e2e/editor.mjs; here only what depends on the window.
  makeFilm(`${WORK}/film.mp4`, 60, 440);
  await button(gm, "Edytuj").click();
  await button(gm, "Wybierz film lub dźwięk").click();
  await dialog("Wybierz film lub dźwięk", `${WORK}\\film.mp4`);
  await gm.getByRole("dialog").getByText("film.mp4").waitFor();
  await button(gm, "Anuluj").click();
  // The same film again, dropped as from the Explorer.
  const target = await gm.locator(".photo-empty").boundingBox(), devtools = await gm.context().newCDPSession(gm);
  for (const type of ["dragEnter", "dragOver", "drop"])
    await devtools.send("Input.dispatchDragEvent", { type, x: target.x + 50, y: target.y + 50, data: { items: [], files: [`${WORK}\\film.mp4`], dragOperationsMask: 1 } });
  await gm.waitForFunction(() => document.querySelector("dialog video")?.readyState >= 2);
  await gm.getByLabel("Pozycja w pliku").fill("40");
  await gm.waitForFunction(() => { const v = document.querySelector("dialog video"); return !v.seeking && v.currentTime === 40 && v.readyState >= 2; });
  await button(gm, "Początek tutaj").first().click();
  await button(gm, "Zapisz fragmenty").click();
  await gm.waitForFunction(() => Math.abs(document.querySelector(".clip-preview video")?.duration - 10) < 0.2);
  await gm.getByLabel("Odpowiedź").fill("Film");
  await button(gm, "Wróć do zestawów").click();
  step("a fragment of a film cut");

  await button(gm, "Eksportuj").click();
  await dialog("Eksportuj zestaw", `${WORK}\\export.zip`);
  await gm.getByText("Wyeksportowano zestaw").waitFor();
  assert.ok(statSync(`${WORK}/export.zip`).size > 1000);
  await button(gm, "Importuj").click();
  await dialog("Importuj zestaw", `${WORK}\\export.zip`);
  const copy = gm.getByRole("listitem", { name: "Mój pierwszy: quiz (2)" });
  await copy.waitFor();
  await gm.screenshot({ path: "e2e/output/home.png" });
  step("exported and imported");
  await button(copy, "Usuń").click();
  await button(gm.getByRole("dialog"), "Usuń").click();
  await copy.waitFor({ state: "detached" });
  assert.deepEqual(readdirSync(LIBRARY), ["Mój-pierwszy-quiz"]);
  step("the copy was moved to the recycle bin");

  await retry(async () => assert.ok((await fetch(SERVICE)).ok));
  await button(gm, "Graj").click();
  await gm.getByLabel("Jak w zestawie").check();
  await button(gm, "Otwórz sesję").click();
  const code = await gm.locator(".room-code").textContent();
  await gm.waitForFunction(() => !document.querySelector("header .error"));
  const player = await browser.newPage();
  player.setDefaultTimeout(10_000);
  await player.goto(`${SERVICE}/#${code}`);
  await player.getByLabel("Nick").fill("Ola");
  await button(player, "Dołącz").click();
  await gm.getByText("gotowy").waitFor();
  await button(gm, "Start").click();
  await player.locator(".buzzer:enabled").click();
  await button(gm, "Poprawna").click();
  await gm.getByLabel("Punkty: Ola", { exact: true }).getByText("10").waitFor();
  await gm.waitForFunction(() => document.documentElement.dataset.unsaved === "");
  // A crash in the middle of the game: nothing has a chance to say goodbye.
  execFileSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
  ({ child, page: gm } = await launch());
  const session = gm.getByRole("listitem", { name: /^Sesja: / });
  await session.getByText("Rozegrane pytania: 1 z 2").waitFor();
  await button(session, "Wznów").click();
  assert.equal(await gm.locator(".room-code").textContent(), code);
  // The browser needs about half a minute to notice that the connection is dead; then the page returns by itself.
  await gm.getByText("gotowy").waitFor({ timeout: 50_000 });
  assert.equal(await gm.getByLabel("Punkty: Ola", { exact: true }).textContent(), "10");
  step("the session continues after the application was killed");
  await button(gm, "Wznów grę").click();
  execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -Name W -Namespace N -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int c);'; [N.W]::ShowWindow((Get-Process -Id ${child.pid}).MainWindowHandle, 6)`], { stdio: "ignore" });
  await player.locator(".stage-media").waitFor();
  const [width, height] = await player.locator(".stage-media").evaluate(async (i) => { await i.decode(); return [i.naturalWidth, i.naturalHeight]; });
  assert.ok(Math.abs(width / height - (0.12 * 1920) / (0.16 * 1280)) < 0.05, `only the selected fragment is sent: ${width}x${height}`);
  await player.screenshot({ path: "e2e/output/player-own-question.png" });
  await player.locator(".buzzer:enabled").click();
  await player.locator(".stage-floor", { hasText: "Odpowiadasz!" }).waitFor();
  step("played with the window minimised");

  await button(gm, "Zakończ sesję").click();
  await button(gm, "Zakończ").click();
  await button(session, "Usuń").click();
  await button(gm.getByRole("dialog"), "Usuń").click();
  await session.waitFor({ state: "detached" });
  assert.deepEqual(readdirSync(`${LIBRARY}/.sessions`), []);
  step("the saved session was moved to the recycle bin");

  assert.ok(readFileSync(`${WORK}/original.png`).equals(photo), "the original photo is untouched");
  assert.ok(existsSync(`${LIBRARY}/Mój-pierwszy-quiz/quiz.sqlite`));
  assert.deepEqual(errors, []);
  console.log("PASSED");
} catch (error) { console.error("FAILED", error, errors); process.exitCode = 1; }
finally {
  await browser?.close();
  for (const c of children) if (c.exitCode === null) try { execFileSync("taskkill", ["/pid", String(c.pid), "/t", "/f"], { stdio: "ignore" }); } catch { /* already gone */ }
  process.exit();
}
