# Architecture

```
GM's computer                                      Player's browser
apps/desktop (C#, WebView2)
  └─ apps/gm (React)          WebRTC, direct       apps/player (React)
       Host ── Game  ◄───────────────────────────►   Session
         │          control channel: JSON              │
         │          media channel: encrypted files     │
         └────► apps/signaling (Cloudflare Worker) ◄───┘
                only introduces the computers; also serves apps/player
```

## Parts

| Path | Responsibility |
|---|---|
| `packages/shared/src/game.ts` | `Game`: all rules and state. No timers, network or UI; time is injected. |
| `packages/shared/src/protocol.ts` | Message types, limits, avatars, validation of player messages |
| `packages/shared/src/peer.ts` | `Peer`: one WebRTC connection with two data channels |
| `packages/shared/src/signaling.ts` | Client of the signalling service |
| `packages/shared/src/crypto.ts` | AES-GCM encryption of media |
| `packages/shared/src/Stage.tsx` | The players' main screen, also rendered as the GM's preview |
| `apps/gm/src/host.ts` | `Host`: connects `Game` with the network; sends views and media |
| `apps/gm/src/samples.ts` | Sample questions and photo cropping; to be replaced by the quiz editor |
| `apps/player/src/session.ts` | `Session`: joining, reconnecting, decrypting media |
| `apps/signaling/src/index.ts` | Worker and the `Room` Durable Object, one per session code |
| `apps/desktop/MainForm.cs` | Window with WebView2 that serves the built `apps/gm` |

## State and views

The GM's side is authoritative. Players never hold game state, only their key and a view.

After every change `Host.publish()` sends each player `Game.viewFor(playerId)`, a complete snapshot. **This function is the only way game data reaches players**, so hidden information must never be added to it. A test checks that it does not leak answers or keys.

Durations are sent as remaining milliseconds, never as timestamps, because clocks differ between computers.

Phases: `lobby → countdown → question ⇄ answering → reveal → countdown … → summary`.

## Connecting

1. The GM opens a WebSocket to `/ws/CODE` and registers with a random secret. The secret lets them reclaim the room after a disconnect. A code owned by someone else closes with 4009 and the GM picks a new one.
2. A player opens the same address; the service tells the GM.
3. The GM creates the offer. ICE candidates are exchanged through the service as they appear.
4. When both data channels are open, the player closes the WebSocket and sends `join` with a key or a nickname.

A room is deleted after 24 hours unless the GM is still connected.

## Media

- Every item has a random id and its own key. Players get the encrypted file in advance, and the key only inside the view that allows it to be shown.
- `Game.wantedMedia()` lists the items of the current and the next question. `Host` sends whatever a player lacks; the player confirms with `have`.
- A question fragment is a separate image containing only the selected pixels, so the rest of the photo cannot be recovered from it.
- Files go in 16 KB chunks on their own channel, with limited buffering, so that buzzes are not stuck behind them.

## Trust

Players are untrusted: `parseToGm` drops anything unexpected, and `Game` checks every action. A session code only allows joining; the GM sees everyone who joins and can remove them in the lobby.
