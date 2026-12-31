// Plays a whole game in real browsers: one Game Master and eight players, connected over WebRTC.
// Usage: npm run build && npm run e2e
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { makeFilm } from "./film.mjs";

// E2E_PLAYER_URL tests a deployed service; the GM's interface must be built with the same address (--mode online).
const PLAYER_URL = process.env.E2E_PLAYER_URL ?? "http://localhost:8787", GM_URL = "http://localhost:5174";
const OUTPUT = "e2e/output";
mkdirSync(OUTPUT, { recursive: true });

const servers = [];
function serve(name, args) {
  const child = spawn(process.execPath, args, { env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  child.log = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => { child.log += d; });
  servers.push({ name, child });
}
function stopServers() {
  for (const { child } of servers) {
    if (child.exitCode !== null) continue;
    if (process.platform === "win32") { try { execFileSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" }); } catch { /* already gone */ } }
    else child.kill();
  }
}
async function waitFor(url) {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${url} did not start\n${servers.map((s) => `${s.name}: ${s.child.log}`).join("\n")}`);
}
const isUp = (url) => fetch(url).then(async (r) => (await r.text()).includes("Snippet Quiz"), () => false);

// The interface normally gets question sets from the Windows application; here the test answers instead.
const photo = (id, text, answer, points, penalty, x, y, width, height) =>
  ({ id, type: "photo", name: "", text, answer, points, penalty, photo: `${id}.svg`, crop: { x, y, width, height }, clip: null, choice: null, level: null });
const SET = { name: "Testowy", level: 1, questions: [
  photo("lighthouse", "Co to za budowla?", "Latarnia morska", 3, 0, 0.44, 0.4, 0.13, 0.16),
  photo("balloon", "Czym można tak podróżować?", "Balon na ogrzane powietrze", 2, 1, 0.44, 0.7, 0.12, 0.18),
  photo("saturn", "Fragment czego widać na obrazku?", "Saturn i jego pierścienie", 4, 2, 0.14, 0.5, 0.2, 0.22),
  { ...photo("film", "Jaki to film?", "Obraz kontrolny", 1, 0, 0, 0, 1, 1), type: "video", photo: null, clip: { question: { file: "question.mp4", start: 0, end: 3 }, answer: { file: "answer.mp4", start: 3, end: 5 }, source: null } },
  { ...photo("balloon", "Co unosi balon?", "Ciepłe powietrze", 0, 0, 0.44, 0.7, 0.12, 0.18), id: "closed", choice: { wrong: ["Woda", "Piasek", "Prąd"], timeLimit: 20, points: [4, 2, 1] } },
  { ...photo("text", "Ile to 2 + 2?", "4", 0, 0, 0, 0, 1, 1), photo: null, choice: { wrong: ["3", "5"], timeLimit: 5, points: [3] } },
  { ...photo("draft", "Niedokończone", "", 1, 0, 0, 0, 1, 1), photo: null },
] };
const text = (id, answer, wrong) => ({ ...photo("text", `Pytanie ${id}?`, answer, 0, 0, 0, 0, 1, 1), id, photo: null, choice: { wrong: [wrong], timeLimit: 0, points: [2] } });
const SETS = { test: SET, other: { name: "Dodatkowy", level: 2, questions: [text("x1", "Tak", "Nie"), { ...text("x2", "Dobrze", "Źle"), level: 3 }, { ...text("x3", "Lewo", "Prawo"), level: 3 },
  { ...photo("saturn", "Co to za planeta?", "Saturn", 1, 0, 0.14, 0.5, 0.2, 0.22), id: "x4", level: 1 }] },
  final: { name: "Finał", level: 1, questions: [text("x5", "Koniec", "Początek")] } };
const sessions = new Map();
async function serveLibrary(page) {
  await page.route("**/api/**", (route) => {
    const film = /media\/(\w+)\.mp4$/.exec(route.request().url())?.[1];
    if (film) return route.fulfill({ contentType: "video/mp4", body: readFileSync(`${OUTPUT}/${film}.mp4`) });
    const file = /media\/(\w+)\.svg$/.exec(route.request().url())?.[1];
    // Edge decodes SVG only through <img>, so the fixtures are converted to PNG beforehand.
    if (file) return route.fulfill({ contentType: "image/png", body: PHOTOS[file] });
    const [, kind, id] = /api\/(\w+)\/?(\w*)$/.exec(route.request().url()), method = route.request().method();
    if (kind === "sessions") {
      if (method === "PUT") sessions.set(id, route.request().postDataJSON());
      if (method === "DELETE") sessions.delete(id);
      if (method !== "GET") return route.fulfill({ status: 204 });
      if (id) return route.fulfill({ json: sessions.get(id) });
      return route.fulfill({ json: [...sessions].map(([id, s]) => ({ id, name: s.name, savedAt: new Date().toISOString(), completed: s.completed, total: s.questions.length, readable: true, players: s.players.map(({ nick, avatar, score }) => ({ nick, avatar, score })) })) });
    }
    if (id) return route.fulfill({ json: SETS[id] });
    return route.fulfill({ json: [
      { id: "other", name: "Dodatkowy", questionCount: 4, readyCount: 4, readable: true, readyByLevel: [1, 1, 2] },
      { id: "final", name: "Finał", questionCount: 1, readyCount: 1, readable: true, readyByLevel: [1, 0, 0] },
      { id: "test", name: SET.name, questionCount: 7, readyCount: 6, readable: true, readyByLevel: [6, 0, 0] },
    ] });
  });
}
const PHOTOS = {};
async function drawPhotos(browser) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  for (const name of ["lighthouse", "balloon", "saturn"]) {
    await page.setContent(`<style>body{margin:0}</style>${readFileSync(`e2e/fixtures/${name}.svg`, "utf8")}`);
    PHOTOS[name] = await page.screenshot();
  }
  await page.close();
}

let browser;
const errors = [];
const started = performance.now();
const step = (text) => console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(5)}s  ${text}`);

try {
  // Servers started by a developer are reused: every session has its own code.
  if (await isUp(PLAYER_URL)) console.log(`Using the service already running at ${PLAYER_URL}`);
  else serve("signaling", ["node_modules/wrangler/bin/wrangler.js", "dev", "--port", "8787", "-c", "apps/signaling/wrangler.jsonc"]);
  if (await isUp(GM_URL)) console.log(`Using the service already running at ${GM_URL}`);
  else serve("gm", ["node_modules/vite/bin/vite.js", "preview", "apps/gm", "-c", "apps/gm/vite.config.ts"]);
  await Promise.all([waitFor(PLAYER_URL), waitFor(GM_URL)]);
  step("servers are up");

  makeFilm(`${OUTPUT}/question.mp4`, 3, 440);
  makeFilm(`${OUTPUT}/answer.mp4`, 2, 880);
  browser = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? "msedge" });
  await drawPhotos(browser);
  const open = async (name, url) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && errors.push(`${name}: ${m.text()}`));
    await page.addInitScript(() => {
      window.tones = 0;
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (...args) { window.tones++; return start.apply(this, args); };
    });
    if (name === "gm") await serveLibrary(page);
    await page.goto(url);
    return page;
  };
  const button = (page, name) => page.getByRole("button", { name, exact: true });

  const gm = await open("gm", GM_URL);
  await gm.getByText("7 pytań, niedokończone: 1").waitFor();
  const play = (name) => button(gm.getByRole("listitem", { name, exact: true }), "Graj").click();
  const uniform = async (on) => {
    await button(gm, "Punktacja").click();
    await gm.getByLabel("Jednakowa punktacja").setChecked(on);
    await gm.screenshot({ path: `${OUTPUT}/scoring-${on}.png` });
    await button(gm, "Gotowe").click();
  };
  await uniform(false); // The first game uses the scoring of the questions.
  await play("Testowy");
  await gm.getByText("zostaną pominięte (1 z 7)").waitFor();
  assert.ok(await gm.getByLabel("Losowa").isChecked());
  assert.equal(await gm.getByLabel("Razem pytań").inputValue(), "6", "all finished questions by default");
  await gm.getByLabel("Jak w zestawie").check();
  await button(gm, "Otwórz sesję").click();
  const code = await gm.locator(".room-code").textContent();
  await gm.waitForFunction(() => !document.querySelector("header .error"));

  const stranger = await open("stranger", `${PLAYER_URL}/#ZZZZZ`);
  await stranger.getByLabel("Nick").fill("Zagubiony");
  await button(stranger, "Dołącz").click();
  await stranger.getByText("Nie znaleziono gry").waitFor();
  step("a wrong code is reported");

  const join = async (page, nick) => {
    await page.getByLabel("Nick").fill(nick);
    await button(page, "Dołącz").click();
  };
  const players = await Promise.all(Array.from({ length: 8 }, async (_, i) => {
    const page = await open(`player ${i + 1}`, `${PLAYER_URL}/#${code}`);
    await page.locator(".avatar-option").nth(i).click();
    await join(page, `Gracz ${i + 1}`);
    await page.locator(".buzzer").waitFor();
    return page;
  }));
  await gm.getByText("Gracze (8/8)").waitFor();
  step("8 players joined over WebRTC");

  await stranger.locator("[name=code]").fill(code);
  await button(stranger, "Dołącz").click();
  await stranger.getByText("komplet graczy").waitFor();
  step("a ninth player is turned away");

  await gm.waitForFunction(() => [...document.querySelectorAll("aside small")].every((s) => s.textContent === "gotowy"));
  step("everyone has the media for the first question");
  await gm.screenshot({ path: `${OUTPUT}/gm-lobby.png` });
  assert.equal(await gm.locator("aside output, aside button[aria-label^=Dodaj]").count(), 0, "no scores in the lobby");
  const countdown = gm.locator(".settings select");
  assert.deepEqual(await countdown.locator("option").allTextContents(), Array.from({ length: 10 }, (_, i) => `od ${i + 1}`));
  assert.equal(await countdown.inputValue(), "3");
  await countdown.selectOption("2");
  await button(gm, "Start").click();
  await players[0].locator(".countdown").waitFor();
  assert.ok(!(await players[0].content()).includes("Co to za budowla"), "the question must stay hidden during the countdown");
  const media = (page) => page.locator(".stage-media").waitFor();
  await Promise.all(players.map(media));
  for (const page of players) assert.ok(!(await page.content()).includes("Latarnia"), "the answer must stay hidden");
  await players[0].screenshot({ path: `${OUTPUT}/player-question.png` });
  step("the question is shown to everyone");

  // All at once: exactly one player may get the floor.
  await Promise.all(players.map((p) => p.locator(".buzzer").click({ timeout: 1000 }).catch(() => {})));
  await gm.locator(".floor").waitFor();
  await gm.waitForTimeout(300);
  const labels = await Promise.all(players.map((p) => p.locator(".buzzer").textContent()));
  assert.equal(labels.filter((l) => l === "Odpowiadasz!").length, 1);
  assert.equal(labels.filter((l) => l.startsWith("Odpowiada Gracz")).length, 7);
  for (const p of players) assert.ok(await p.locator(".buzzer").isDisabled());
  const covers = await Promise.all([...players, gm].map((p) => p.locator(".stage-floor").textContent()));
  assert.equal(covers.filter((c) => c.includes("Odpowiadasz!")).length, 1);
  assert.equal(covers.filter((c) => /Odpowiada: Gracz \d/.test(c)).length, 8, "everyone else sees who is answering");
  for (const p of [...players, gm]) assert.equal(await p.evaluate(() => window.tones), 2, "one signal of two tones");
  await players[(labels.indexOf("Odpowiadasz!") + 1) % 8].screenshot({ path: `${OUTPUT}/player-floor.png` });
  const first = labels.indexOf("Odpowiadasz!");
  await gm.getByRole("button", { name: "Dodaj punkt: Gracz 1" }).click();
  assert.equal(await gm.getByLabel("Punkty: Gracz 1", { exact: true }).textContent(), "1");
  await gm.getByRole("button", { name: "Odejmij punkt: Gracz 1" }).click();
  await gm.screenshot({ path: `${OUTPUT}/gm-answering.png` });
  step(`simultaneous buzz: only player ${first + 1} got the floor`);

  await button(gm, "Błędna").click();
  await players[first].getByText(/Blokada: \d s/).waitFor();
  const second = (first + 1) % 8;
  await players[second].locator(".buzzer:enabled").click();
  await gm.locator(".floor", { hasText: `Gracz ${second + 1}` }).waitFor();
  await button(gm, "Poprawna").click();
  await Promise.all(players.map((p) => p.getByText("Latarnia morska").waitFor()));
  assert.equal(await gm.getByLabel(`Punkty: Gracz ${second + 1}`).textContent(), "3");
  await players[second].screenshot({ path: `${OUTPUT}/player-answer.png` });
  step("wrong answer locks out, correct answer scores and reveals");

  // Refreshing the page must bring the same player back.
  const page = players[second];
  await page.reload();
  await gm.locator("aside li.away", { hasText: `Gracz ${second + 1}` }).waitFor();
  await button(page, "Wróć do gry").click();
  await page.getByText("Latarnia morska").waitFor();
  await media(page);
  assert.equal(await page.evaluate(() => window.tones), 0, "no signal after returning");
  assert.equal(await page.locator(".players .you strong").textContent(), "3");
  step("a player returned after a refresh with the same score");

  await button(gm, "Następne pytanie").click();
  await Promise.all(players.map(async (p) => { await p.getByText("Czym można tak podróżować?").waitFor(); await media(p); }));
  await players[0].keyboard.press("Space");
  await gm.locator(".floor", { hasText: "Gracz 1" }).waitFor();
  await button(gm, "Błędna").click();
  assert.equal(await gm.getByLabel("Punkty: Gracz 1", { exact: true }).textContent(), second === 0 ? "2" : "-1");
  await button(gm, "Pokaż odpowiedź").click();
  await Promise.all(players.map((p) => p.getByText("Balon na ogrzane powietrze").waitFor()));
  step("space bar buzzes, penalty is applied, answer revealed without a winner");

  await button(gm, "Następne pytanie").click();
  await gm.locator(".stage-media").waitFor();
  assert.equal(await button(gm, "Od początku").count(), 0, "a photo cannot be replayed");
  await button(gm, "Pokaż odpowiedź").click();
  await button(gm, "Następne pytanie").click();

  const films = [...players, gm];
  const film = (p) => p.locator("video").evaluate((v) => ({ time: v.currentTime, duration: v.duration, paused: v.paused, ended: v.ended, volume: v.volume }));
  await Promise.all(films.map((p) => p.waitForFunction(() => document.querySelector("video")?.currentTime > 0.3)));
  for (const p of films) assert.ok(Math.abs((await film(p)).duration - 3) < 0.2);
  const allPaused = () => Promise.all(films.map((p) => p.waitForFunction(() => document.querySelector("video").paused)));
  const allPlaying = (from) => Promise.all(films.map((p) => p.waitForFunction((time) => { const v = document.querySelector("video"); return !v.paused && v.currentTime > time; }, from)));
  await button(gm, "Zatrzymaj").click();
  await allPaused();
  const pausedAt = await film(players[3]);
  assert.ok(!pausedAt.ended);
  await gm.screenshot({ path: `${OUTPUT}/gm-film.png` });
  await button(gm, "Wznów").click();
  await allPlaying(pausedAt.time);
  await players[0].locator(".buzzer:enabled").click();
  await allPaused();
  const stopped = await film(players[3]);
  assert.ok(!stopped.ended && stopped.time < 2.9, "the film stops while someone is answering");
  await players[3].screenshot({ path: `${OUTPUT}/player-film.png` });
  await button(gm, "Błędna").click();
  await Promise.all(films.map((p) => p.waitForFunction((from) => document.querySelector("video").currentTime > from, stopped.time)));
  await Promise.all(films.map((p) => p.waitForFunction(() => document.querySelector("video").ended)));
  await button(gm, "Od początku").click();
  await Promise.all(films.map((p) => p.waitForFunction(() => { const v = document.querySelector("video"); return !v.paused && v.currentTime < 2.5; })));
  await players[1].getByLabel("Głośność").fill("0.2");
  await button(gm, "Pokaż odpowiedź").click();
  await Promise.all(films.map((p) => p.waitForFunction(() => { const v = document.querySelector("video"); return v?.currentTime > 0.1 && Math.abs(v.duration - 2) < 0.2; })));
  assert.ok(Math.abs((await film(players[1])).volume - 0.04) < 0.001, "the volume is remembered");
  step("a film plays for everyone, stops for an answer, continues and can be replayed");
  await button(gm, "Następne pytanie").click();

  const scoreOf = async (nick) => Number(await gm.getByLabel(`Punkty: ${nick}`, { exact: true }).textContent());
  const option = (p, text) => p.locator(".option", { hasText: text });
  await Promise.all(players.map((p) => p.locator(".option:enabled").first().waitFor()));
  assert.equal(await players[0].locator(".buzzer").count(), 0, "no buzzer in a multiple choice question");
  const order = await players[0].locator(".option-text").allTextContents();
  for (const p of [...players, gm]) assert.deepEqual(await p.locator(".option-text").allTextContents(), order, "the same order for everyone");
  const before = await Promise.all(players.map((_, i) => scoreOf(`Gracz ${i + 1}`)));
  await option(players[2], "Ciepłe powietrze").click();
  await Promise.all([...players, gm].map((p) => option(p, "Ciepłe powietrze").getByText("Gracz 3").waitFor()));
  assert.ok(await option(players[2], "Woda").isDisabled(), "a choice is final");
  assert.equal(await players[4].locator(".option.correct").count(), 0, "the correct option stays hidden");
  const at = order.findIndex((o) => o.includes("Woda"));
  await players[3].keyboard.press(String(at + 1));
  await gm.getByText("Odpowiedzi: 2 z 8").waitFor();
  await players[4].screenshot({ path: `${OUTPUT}/player-choice.png` });
  for (const [n, i] of [0, 1, 4, 5, 6].entries()) { await option(players[i], "Ciepłe powietrze").click(); await gm.getByText(`Odpowiedzi: ${n + 3} z 8`).waitFor(); }
  assert.equal(await scoreOf("Gracz 3"), before[2], "no points before the reveal");
  await option(players[7], "Ciepłe powietrze").click(); // The last one; the answer appears by itself.
  await Promise.all(players.map((p) => p.locator(".option.correct", { hasText: "Ciepłe powietrze" }).waitFor()));
  const gained = (await Promise.all(players.map((_, i) => scoreOf(`Gracz ${i + 1}`)))).map((s, i) => s - before[i]);
  assert.deepEqual(gained, [2, 1, 4, 0, 1, 1, 1, 1], "points by order, the last value for the rest");
  for (const p of players) assert.ok(await p.locator(".board").evaluate((b) => b.scrollHeight <= b.clientHeight), "everything fits on the screen after the reveal");
  await players[4].screenshot({ path: `${OUTPUT}/player-choice-answer.png` });
  await gm.screenshot({ path: `${OUTPUT}/gm-choice-answer.png` });
  step("a multiple choice question: visible choices, points by order");

  await button(gm, "Następne pytanie").click();
  await option(players[0], "4").click();
  assert.equal(await players[1].locator(".stage-media").count(), 0);
  await players[1].getByText(/Pozostało [1-5] s/).waitFor();
  await players[1].screenshot({ path: `${OUTPUT}/player-choice-text.png` });
  await players[1].locator(".option.correct", { hasText: "4" }).waitFor();
  assert.ok(await option(players[1], "4").isDisabled(), "too late");
  step("the answer to a question with text only appears when the time is up");
  await button(gm, "Zakończ grę").click();
  await Promise.all(players.map((p) => p.getByText("Koniec gry").waitFor()));
  await players[0].screenshot({ path: `${OUTPUT}/player-summary.png` });
  step("summary is shown to everyone");

  await button(players[0], "Wróć na stronę główną").click();
  assert.equal(await players[0].locator("[name=code]").inputValue(), "", "a finished game must not be offered again");
  await button(gm, "Wróć na stronę główną").click();
  const listed = gm.getByRole("listitem", { name: /^Sesja: / });
  await gm.getByRole("region", { name: "Zakończone sesje" }).getByText("Zakończona").waitFor();
  assert.equal(await gm.getByRole("region", { name: "Zapisane sesje" }).count(), 0);
  assert.equal(await button(listed, "Wznów").count(), 0, "a finished session cannot be continued");
  await button(listed, "Usuń").click();
  await button(gm.getByRole("dialog"), "Usuń").click();
  await listed.waitFor({ state: "detached" });
  await gm.waitForTimeout(1500);
  assert.ok(await players[1].getByText("Koniec gry").isVisible(), "final scores stay after the session is closed");
  assert.equal(await players[1].locator(".banner").count(), 0);
  step("everyone can go back to the start page");

  await uniform(true);
  await play("Testowy");
  await gm.getByRole("checkbox", { name: "Dodatkowy" }).check();
  const all = gm.getByLabel("Razem pytań"), share = (name) => gm.getByLabel(`Liczba pytań: ${name}`);
  assert.equal(await all.inputValue(), "10");
  await all.fill("30");
  assert.equal(await all.inputValue(), "10", "not more than there are");
  await all.fill("4");
  const split = async () => [await share("Testowy").textContent(), await share("Dodatkowy").textContent()];
  assert.deepEqual(await split(), ["pytania w grze: 2 z 6", "pytania w grze: 2 z 4"], "split equally");
  await all.fill("3");
  const boundary = gm.getByRole("slider", { name: "Granica: Dodatkowy i Testowy" });
  const bar = await gm.locator(".proportions").boundingBox();
  await boundary.hover();
  await gm.mouse.down();
  await gm.mouse.move(bar.x + bar.width * 0.35, bar.y + 10, { steps: 4 });
  await gm.mouse.up();
  for (let i = 0; i < 2; i++) await boundary.press("ArrowLeft");
  assert.equal(await boundary.getAttribute("aria-valuetext"), "Dodatkowy 33%, Testowy 67%");
  assert.deepEqual(await split(), ["pytania w grze: 2 z 6", "pytania w grze: 1 z 4"], "split by proportions");
  const level = (group, name) => gm.getByRole("group", { name: group }).getByRole("checkbox", { name });
  const everywhere = "Poziomy we wszystkich zestawach";
  assert.ok(await level("Poziomy: Testowy", "Trudny").isDisabled(), "no such questions");
  await level("Poziomy: Dodatkowy", "Łatwy").uncheck();
  assert.ok(await level(everywhere, "Łatwy").evaluate((box) => box.indeterminate), "different in the two sets");
  await level(everywhere, "Trudny").uncheck();
  assert.deepEqual(await split(), ["pytania w grze: 2 z 6", "pytania w grze: 1 z 1"], "only the chosen levels");
  await gm.getByLabel("Jak w zestawie").check();
  await gm.screenshot({ path: `${OUTPUT}/setup.png` });
  await button(gm, "Zmień punktację").click();
  assert.deepEqual(await Promise.all([1, 2, 3].map((n) => gm.getByLabel(`Punkty, pytanie ${n}`).inputValue())), ["10", "10", "20, 10, 5, 3, 2, 0"]);
  await gm.getByLabel("Punkty, pytanie 1").fill("7");
  await gm.getByLabel("Punkty, pytanie 3").fill("6, 3");
  await gm.getByLabel("Kara za błąd we wszystkich").fill("1");
  await button(gm, "Ustaw").click();
  await gm.screenshot({ path: `${OUTPUT}/setup-scoring.png` });
  await button(gm, "Otwórz sesję").click();
  assert.equal(SET.questions[0].points, 3);
  const nextCode = await gm.locator(".room-code").textContent();
  assert.notEqual(nextCode, code);
  await gm.waitForFunction(() => !document.querySelector("header .error"));
  await gm.getByLabel("Odliczanie także po błędnej odpowiedzi").check();
  await gm.locator(".settings select").selectOption("1");
  await gm.screenshot({ path: `${OUTPUT}/gm-settings.png` });
  for (const [i, p] of players.slice(0, 2).entries()) {
    if (i === 1) await button(p, "Wróć na stronę główną").click();
    await p.locator("[name=code]").fill(nextCode);
    await join(p, `Gracz ${i + 1}`);
    await p.locator(".buzzer").waitFor();
  }
  await button(players[0], "Wyjdź z gry").click();
  await gm.locator("aside li.away", { hasText: "Gracz 1" }).waitFor();
  await players[0].locator("[name=code]").fill(nextCode);
  await button(players[0], "Wróć do gry").click();
  await gm.locator("aside li.away").waitFor({ state: "detached" });
  await gm.waitForFunction(() => [...document.querySelectorAll("aside small")].every((s) => s.textContent === "gotowy"));
  await button(gm, "Start").click();
  await players[0].locator(".buzzer:enabled").click();
  await button(gm, "Błędna").click();
  await players[1].locator(".stage.covered .countdown").waitFor();
  assert.ok(await players[1].locator(".buzzer").isDisabled(), "nobody can buzz during the countdown");
  assert.ok(await players[1].getByText("Co to za budowla?").isVisible(), "the question stays on the screen");
  await players[1].screenshot({ path: `${OUTPUT}/player-resuming.png` });
  await players[1].locator(".buzzer:enabled").click();
  await gm.locator(".floor", { hasText: "Gracz 2" }).waitFor();
  step("optional countdown after a wrong answer");
  await button(gm, "Poprawna").click();
  assert.deepEqual([await scoreOf("Gracz 1"), await scoreOf("Gracz 2")], [-1, 7], "the scoring of this session is used");
  step("questions of two sets with changed scoring; players can leave and return");

  await button(gm, "Następne pytanie").click();
  await players[0].locator(".buzzer:enabled").click();
  await button(gm, "Błędna").click();
  assert.equal(await scoreOf("Gracz 1"), -2);
  await button(gm, "Zakończ sesję").click();
  await gm.screenshot({ path: `${OUTPUT}/gm-end.png` });
  await button(gm, "Zakończ").click();
  await Promise.all(players.slice(0, 2).map((p) => p.getByText("Mistrz Gry przerwał i zapisał grę").waitFor()));
  await players[0].screenshot({ path: `${OUTPUT}/player-saved.png` });
  await listed.getByText("Rozegrane pytania: 1 z 3").waitFor();
  // A finished one next to it, only for the look at both lists.
  const [unfinished] = [...sessions.values()];
  sessions.set("done", { ...unfinished, completed: unfinished.questions.length });
  await gm.reload();
  await gm.getByRole("region", { name: "Zakończone sesje" }).waitFor();
  assert.deepEqual(await gm.locator("main h2").allTextContents().then((all) => all.slice(-2)), ["Zapisane sesje", "Zakończone sesje"]);
  await gm.screenshot({ path: `${OUTPUT}/gm-sessions.png` });
  await button(gm.getByRole("region", { name: "Zapisane sesje" }), "Wznów").click();
  sessions.delete("done");
  assert.equal(await gm.locator(".room-code").textContent(), nextCode, "the same link works again");
  await gm.waitForFunction(() => !document.querySelector("header .error"));
  await gm.locator("aside li.away").nth(1).waitFor();
  await gm.screenshot({ path: `${OUTPUT}/gm-resumed.png` });
  await Promise.all(players.slice(0, 2).map((p) => button(p, "Wróć do gry").click()));
  await gm.waitForFunction(() => [...document.querySelectorAll("aside small")].every((s) => s.textContent === "gotowy"));
  assert.deepEqual([await scoreOf("Gracz 1"), await scoreOf("Gracz 2")], [-1, 7], "the interrupted question does not count");
  await button(gm, "Wznów grę").click();
  await players[0].getByText("Czym można tak podróżować?").waitFor();
  await gm.getByText("Pytanie 2 z 3").waitFor();
  await players[0].locator(".buzzer:enabled").click();
  await button(gm, "Poprawna").click();
  assert.equal(await scoreOf("Gracz 1"), 9);
  await button(gm, "Następne pytanie").click();
  await gm.getByText("poziom średni").waitFor();
  await option(players[0], "Tak").click();
  await option(players[1], "Nie").click();
  await option(players[0], "Nie").getByText("−1").waitFor();
  assert.deepEqual([await scoreOf("Gracz 1"), await scoreOf("Gracz 2")], [15, 6], "a wrong choice costs points only when a penalty is set");
  await players[0].screenshot({ path: `${OUTPUT}/player-choice-penalty.png` });
  step("the session was interrupted, saved and continued with the same players");
  await button(gm, "Zakończ sesję").click();
  await button(gm, "Zakończ").click();

  await play("Dodatkowy");
  await gm.getByRole("checkbox", { name: "Finał" }).check();
  await gm.getByLabel("Turniej").check();
  await gm.screenshot({ path: `${OUTPUT}/setup-tournament.png` });
  await button(gm, "Otwórz sesję").click();
  const tournamentCode = await gm.locator(".room-code").textContent();
  await gm.waitForFunction(() => !document.querySelector("header .error"));
  await gm.locator(".settings select").selectOption("1");
  const pair = players.slice(0, 2);
  for (const [i, p] of pair.entries()) {
    await p.locator("[name=code]").fill(tournamentCode);
    await join(p, `Gracz ${i + 1}`);
    await p.locator(".topics").waitFor();
  }
  assert.equal(await players[0].locator("button.topic").count(), 0, "in the lobby the board is only shown");
  await button(gm, "Start").click();
  const correct = { x1: "Tak", x2: "Dobrze", x3: "Lewo", x5: "Koniec" };
  /** Whatever was drawn, `first` answers correctly, then the other one. */
  const solve = async (first, second) => {
    await first.locator(".option:enabled, .buzzer:enabled").first().waitFor();
    const id = /Pytanie (x\d)/.exec(await first.locator(".stage-question").textContent())?.[1];
    if (id) {
      for (const p of [first, second]) { await option(p, correct[id]).click(); await option(gm, correct[id]).locator(".pick").nth(p === first ? 0 : 1).waitFor(); }
    } else {
      await first.locator(".stage-media").waitFor();
      await first.locator(".buzzer").click();
      await button(gm, "Poprawna").click();
    }
    await button(gm, "Następne pytanie").click();
  };
  await solve(players[1], players[0]);
  await players[1].getByText("Wybierz następne pytanie!").waitFor();
  await players[0].getByText("Następne pytanie wybiera Gracz 2").waitFor();
  assert.equal(await players[0].locator("button.topic").count() + await button(players[0], "Losowe pytanie").count(), 0, "only one player chooses");
  assert.ok(await players[0].locator("span.topic.empty").count() >= 2, "levels without questions are greyed out");
  await players[1].screenshot({ path: `${OUTPUT}/player-choosing.png` });
  await players[0].screenshot({ path: `${OUTPUT}/player-waiting.png` });
  await gm.screenshot({ path: `${OUTPUT}/gm-choosing.png` });
  const cell = players[1].locator("button.topic").last(), topic = (await cell.evaluate((b) => `${b.closest("li").querySelector("h3").textContent}, ${b.firstChild.textContent.trim().toLowerCase()}`));
  await cell.click();
  await players[0].locator(".stage-topic", { hasText: topic }).waitFor();
  await solve(players[0], players[1]);
  await button(players[0], "Losowe pytanie").click();
  await solve(players[0], players[1]);
  const last = await gm.locator("button.topic").count() > 0;
  if (last) await gm.locator("button.topic").first().click(); // The Game Master chooses for the player.
  await solve(players[1], players[0]);
  await gm.getByText("Pytanie 5 z 5").waitFor(); // The only question left needs no choosing.
  await players[1].screenshot({ path: `${OUTPUT}/player-tournament.png` });
  await gm.waitForFunction(() => document.documentElement.dataset.unsaved === "");
  const kept = [...sessions.values()].at(-1);
  assert.deepEqual([kept.tournament, kept.completed, new Set(kept.questions.map((q) => q.id)).size], [true, 4, 5]);
  step("a tournament: the winner chooses the set and the level");

  assert.deepEqual(errors, []);
  console.log("PASSED");
} catch (error) {
  console.error("FAILED", error, errors);
  process.exitCode = 1;
} finally {
  await browser?.close();
  stopServers();
}
