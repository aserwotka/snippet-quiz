// Smoke test of the Windows application: one player joins and plays while the window is minimised.
// Usage: npm run build:desktop && npm run e2e:desktop
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const PORT = 9333;
mkdirSync("e2e/output", { recursive: true });
const children = [
  spawn(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "dev", "--port", "8787", "-c", "apps/signaling/wrangler.jsonc"], { stdio: "ignore", env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" } }),
  spawn("apps/desktop/bin/Release/net10.0-windows/SnippetQuiz.exe", [], { stdio: "ignore", env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` } }),
];
const retry = async (action) => {
  for (let i = 0; ; i++) {
    try { return await action(); } catch (e) { if (i > 60) throw e; await new Promise((r) => setTimeout(r, 250)); }
  }
};
let browser;
try {
  await retry(async () => assert.ok((await fetch("http://localhost:8787")).ok));
  // Attaching before the first navigation would leave Playwright with a page that no longer exists.
  await retry(async () => assert.match(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).text(), /snippet-quiz\.example/));
  const app = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const gm = app.contexts()[0].pages().find((page) => page.url().includes("snippet-quiz.example"));
  gm.setDefaultTimeout(15_000);
  const errors = [];
  gm.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await gm.getByRole("button", { name: "Otwórz sesję" }).click();
  const code = await gm.locator(".room-code").textContent();
  browser = await chromium.launch({ channel: "msedge" });
  const player = await browser.newPage();
  player.setDefaultTimeout(15_000);
  await gm.waitForTimeout(1000);
  assert.equal(await gm.locator("header .error").count(), 0, `no signalling: ${errors}`);
  await player.goto(`http://localhost:8787/#${code}`);
  await player.getByLabel("Nick").fill("Ola");
  await player.getByRole("button", { name: "Dołącz", exact: true }).click();
  await player.locator(".buzzer").waitFor();
  await gm.getByText("gotowy").waitFor();
  await gm.screenshot({ path: "e2e/output/desktop.png" });
  await gm.getByRole("button", { name: "Start" }).click();
  const minimise = `Add-Type -Name W -Namespace N -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int c);'; [N.W]::ShowWindow((Get-Process -Id ${children[1].pid}).MainWindowHandle, 6)`;
  execFileSync("powershell", ["-NoProfile", "-Command", minimise], { stdio: "ignore" });
  const t = performance.now();
  await player.locator(".stage-media").waitFor();
  await player.locator(".buzzer:enabled").click();
  await player.getByText("Odpowiadasz!").waitFor();
  assert.deepEqual(errors, []);
  console.log(`PASSED: played with the window minimised (${((performance.now() - t) / 1000).toFixed(1)} s to question and buzz)`);
} catch (error) { console.error("FAILED", error); process.exitCode = 1; }
finally {
  await browser?.close();
  for (const c of children) try { execFileSync("taskkill", ["/pid", String(c.pid), "/t", "/f"], { stdio: "ignore" }); } catch { /* already gone */ }
  process.exit();
}
