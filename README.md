# Snippet Quiz

A quiz game for a group of friends: the Game Master shows a snippet of a photo, video or sound, and the players guess what it is.

This is a non-commercial project at an early stage. The Game Master can create sets of questions with photos, films and sounds and play them with up to 8 players, also in sessions saved and continued later; see the [project state](docs/project-state.md) for what works and what is planned, and the [wiki](docs/wiki/README.md) for technical notes.

## How it works

| Part | Role |
|---|---|
| `apps/desktop` | Windows application of the Game Master (C#, WebView2). Hosts the interface from `apps/gm`. |
| `apps/gm` | Game Master's interface. Runs the session and sends media to the players. |
| `apps/library` | Question sets and saved sessions on the Game Master's disk (C#, SQLite). |
| `apps/player` | The page opened by players in a browser. |
| `apps/signaling` | Cloudflare Worker. Serves the player page and introduces computers to each other; never sees questions, media or scores. |
| `packages/shared` | Game rules, protocol, encryption and WebRTC connections. |

## Running locally

Requires Windows, Node.js 26, the .NET 10 SDK and FFmpeg in PATH.

```sh
npm install
npm run build
npm run signaling   # first terminal: player page at http://localhost:8787
npm run desktop     # second terminal: the Game Master's application
```

## Tests

```sh
npm run typecheck
npm test              # game rules
npm run test:library  # question sets
npm run e2e           # a whole game with 8 players in real browsers (Microsoft Edge)
npm run e2e:editor    # choosing fragments of films and sounds
npm run build:desktop && npm run e2e:desktop
```

## License

[MIT](LICENSE)
