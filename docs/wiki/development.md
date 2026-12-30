# Development

## Environment

Windows, Node.js 26, .NET 10 SDK, Microsoft Edge (tests), WebView2 Runtime. FFmpeg in PATH (the application and tests).

## Commands

| Command | Purpose |
|---|---|
| `npm run signaling` | Signalling service and the built player page on port 8787 |
| `npm run desktop` | Builds everything and starts the GM's application |
| `npm run desktop:online` | The same, connected to the deployed service |
| `npm run build` | Builds `apps/player` and `apps/gm` |
| `npm run build:desktop` | The above plus the C# application |
| `npm run typecheck`, `npm test` | Types; game rules |
| `npm run test:library` | C# library: files, databases of sets and sessions, ZIP |
| `npm run e2e` | Whole game in Edge; screenshots in `e2e/output` |
| `npm run e2e:editor` | Editor of films and sounds with the real library and FFmpeg, without a window |
| `npm run e2e:desktop` | The Windows application: editor, restart, export, import, recycle bin, game continued after a crash and while minimised |

In PowerShell with script execution disabled, use `npm.cmd` instead of `npm`.

The GM's interface connects to `VITE_SIGNALING_URL`, set at build time; the default is `http://localhost:8787`.

## Pitfalls

- **React bundled twice.** The folder is `C:\Repos` on disk, but is often opened as `C:\repos`. Vite then treats React as two packages and the page fails with `Cannot read properties of null (reading 'useState')`. `resolve.dedupe` in both Vite configurations prevents it.
- **Outdated interface in the Windows application.** It contains a copy of `apps/gm/dist`. After changing the interface use `npm run build:desktop`, not only `npm run build`.
- **Locked files.** `build:desktop` fails while the application is running. It may be the user's: ask them to close it.
- **Background throttling.** WebView2 slows down minimised windows. The browser arguments in `MainForm.cs` turn that off; the game would otherwise stall when covered by Discord.
- **HTTPS in the WebView.** WebRTC and encryption need a secure origin, hence the virtual host `https://snippet-quiz.example`.
- **WebView2 package** references its WPF control even in a Windows Forms project; the project file removes it.
- **Attaching Playwright to WebView2** before its first navigation leaves a dead page object. `e2e/desktop.mjs` waits for the address first.
- **Effects returning a value.** In new Edge versions `scrollIntoView` returns a value; an effect written as `() => element.scrollIntoView()` passes it to React as a cleanup function and the page crashes. Use braces.
- **Saving while dragging.** `Autosave` must never start the next save right after the previous one: it once saved 50 times a second while the mouse moved. A test guards this.
- **Stopped FFmpeg.** Windows keeps its output file locked for a moment, so erasing is repeated.
- **Seeking while dragging.** Setting `currentTime` on every mouse move interrupts hundreds of reads, and a media element can fail for a moment. `ClipEditor` starts the next seek only after the previous one and loads the film again after an error. The user sometimes saw such an error on 2026-12-30; it could not be reproduced, so the cause is not certain, and the message now shows its code.
- **A GM who disappears without a goodbye.** After a crash the player's browser reports the lost connection only after about 30 s; then the page reconnects by itself.
- **Closing the window.** WinForms reports `UserClosing` only for the X button; other programs cause `TaskManagerClosing`. `MainForm` waits for unsaved changes in both cases.
- **Blob bodies.** WebView2 may not pass a `Blob` request body to the application, so `api.ts` sends an `ArrayBuffer`.
- **Tests and the user's sets.** `SNIPPET_QUIZ_LIBRARY` points the application to another folder. Automated tests must always set it. They leave their folders in `e2e/output` and in the build output, both ignored by git. `e2e:desktop` also leaves a removed set and a removed session in the Windows recycle bin.
- **Testing while the application is open.** Its files are locked, so build elsewhere with `dotnet build apps/desktop -c Release -o <folder>` and set `SNIPPET_QUIZ_EXE` for `e2e:desktop`.
- **LF/CRLF warnings** from git on Windows are harmless.

## Deployment

The service is deployed to the user's Cloudflare account as the Worker `snippet-quiz`. The address is deliberately not in the public repository: it is in `apps/gm/.env.online` (ignored by git) as `VITE_SIGNALING_URL`.

- `npm run deploy` builds and publishes the player page and the signalling service. Ask the user first. It needs `npx wrangler login` once per computer.
- After a change in `packages/shared` or `apps/player`, deploy and rebuild the GM's application together: both sides must use the same protocol.
- To test the deployed service, build the interface with `npm run build -w @snippet-quiz/gm -- --mode online` and run `npm run e2e` with `E2E_PLAYER_URL` set to the address. Run `npm run build` afterwards to return to local testing.
