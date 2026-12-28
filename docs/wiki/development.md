# Development

## Environment

Windows, Node.js 26, .NET 10 SDK, Microsoft Edge (tests), WebView2 Runtime. FFmpeg is installed for future work and not used yet.

## Commands

| Command | Purpose |
|---|---|
| `npm run signaling` | Signalling service and the built player page on port 8787 |
| `npm run desktop` | Builds everything and starts the GM's application |
| `npm run build` | Builds `apps/player` and `apps/gm` |
| `npm run build:desktop` | The above plus the C# application |
| `npm run typecheck`, `npm test` | Types; game rules |
| `npm run e2e` | Whole game in Edge; screenshots in `e2e/output` |
| `npm run e2e:desktop` | The Windows application with one player, minimised; needs port 8787 free |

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
- **LF/CRLF warnings** from git on Windows are harmless.

## Deployment

Not done yet. It needs the user's Cloudflare account and a `workers.dev` name: `npm run build`, then `npm run deploy -w @snippet-quiz/signaling`, and a GM build with `VITE_SIGNALING_URL` set to the deployed address. Publishing requires the user's consent.
