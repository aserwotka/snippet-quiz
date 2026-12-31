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
| `packages/shared/src/Board.tsx`, `levels.ts` | Board of a tournament; difficulty levels |
| `packages/shared/src/Options.tsx` | Options of a multiple choice question, choosing, who chose what |
| `apps/gm/src/ChoiceFields.tsx` | Editing options, time limit and points |
| `apps/gm/src/host.ts` | `Host`: connects `Game` with the network; sends views and media |
| `packages/shared/src/Clip.tsx` | Playing a film or a sound under the game's control |
| `packages/shared/src/volume.tsx` | One volume for everything; the generated buzz signal |
| `apps/gm/src/ClipEditor.tsx` | Choosing fragments of a film or a recording |
| `apps/gm/src/questions.ts` | Reducing photos, cutting fragments, turning a set into a game |
| `apps/gm/src/Home.tsx`, `Editor.tsx`, `CropBox.tsx` | List of sets, editor, selecting a fragment |
| `apps/gm/src/api.ts`, `autosave.ts` | Requests to the library; saving after every change |
| `apps/gm/src/SessionSetup.tsx`, `Proportions.tsx`, `sessions.ts` | Choosing questions and scoring for a session; drawing, splitting between sets, loading a saved session |
| `apps/gm/src/scoring.ts`, `ScoringDialog.tsx` | One scoring for all sets and each level, kept in `localStorage` of the application; `scored` applies it to the questions of a new session |
| `apps/library/SessionStore.cs` | Saved sessions |
| `apps/library` | C#: question sets on the disk, SQLite, ZIP, and the `/api` used by the interface |
| `apps/library/MediaSources.cs` | FFmpeg: checking, converting and cutting films and recordings |
| `apps/player/src/session.ts` | `Session`: joining, reconnecting, decrypting media |
| `apps/signaling/src/index.ts` | Worker and the `Room` Durable Object, one per session code |
| `apps/desktop/MainForm.cs` | Window with WebView2, file dialogs, safe closing |
| `apps/desktop/InterfaceServer.cs` | Answers the interface's requests: files of the built `apps/gm`, and `/api` |

## Question sets

```
%USERPROFILE%\Snippet-Quiz\<Set-name>\
  quiz.sqlite     tables info and question; PRAGMA user_version is the format version
  media\          photos and fragments of films, random names
```

- The interface calls `fetch("/api/...")`. `InterfaceServer` intercepts these requests inside the application: there is no network port, so other programs cannot reach the library.
- The editor always saves the whole set in one transaction. The question order is the order of the list.
- `question.level` is empty when the question has the level of its set (`info.level`); `levelOf` in `levels.ts` combines them.
- The folder name identifies a set and does not change when the set is renamed.
- `LibraryApi` checks everything it receives, and an imported database is read, validated and written anew.
- For a new question type, extend `Question` in `Model.cs`, `QuizFile.cs` (raise the format version and keep reading the previous one: the user has real sets now) and `api.ts`.

### Sessions

`%USERPROFILE%\Snippet-Quiz\.sessions\<id>.sqlite`: tables `info`, `player` and `question`. A session refers to questions by the folder of the set and the question id, with its own scoring, and never changes the sets. The first `completed` questions have been played.

- `Host.save()` runs after every change and writes only when something worth keeping is different. `Game.progress` leaves out the penalties of an unfinished question (`Player.provisional`), because it will be asked again.
- `loadSession` finds the remaining questions in the current sets, so later corrections of texts and photos are used. `Game` gets only these, together with the number already played.
- The room code and the secret for the signalling service are saved too, so the players' links and remembered keys work after continuing. If someone else has taken the code meanwhile, the GM gets a new one and players type their keys.
- `ended` with `saved: true` tells players to keep their key.

### Films and recordings

1. The GM chooses a file in a Windows dialog or drops it. A page does not know the path of a dropped file, so `dropped.ts` passes the file object to `MainForm`, which answers with the path. `MediaSources` checks it with `ffprobe` and gives it an id; the interface plays it from `/api/source/<id>/media` with Range requests.
2. A format browsers cannot play is first converted to a temporary copy, used only for choosing. The picture is copied without conversion when possible.
3. `Editor` queues the cutting and runs one job at a time. Leaving the editor waits for the queue, and so does closing the window (`data-cutting` on the root element). Fragments are cut from the original file to H.264/AAC (MP4, or M4A for sound), without metadata, because a title would give the answer away.
4. The path of the original is kept in the set so that fragments can be changed. It is removed from exported and imported sets.

## State and views

The GM's side is authoritative. Players never hold game state, only their key and a view.

After every change `Host.publish()` sends each player `Game.viewFor(playerId)`, a complete snapshot. **This function is the only way game data reaches players**, so hidden information must never be added to it. A test checks that it does not leak answers or keys.

Durations are sent as remaining milliseconds, never as timestamps, because clocks differ between computers.

Phases: `lobby → countdown → question ⇄ answering → reveal → countdown … → summary`. With the countdown after a wrong answer turned on: `answering → resuming → question`. Multiple choice: `question → reveal`, by itself when everyone present has chosen or the time is up. Tournament: `reveal → choosing → preparing → countdown`.

A question is answered by choosing when it has `choice`; otherwise aloud. In a set the correct option is the question's `answer`, and `choice.wrong` holds the others; `prepareGame` shuffles them. A player's `choose` message carries the time measured on their screen, which `Game` limits to a believable range.

In a tournament `Game.pick` moves the chosen question to the current place, so the order of `Game.order` is always the order of the game, and it is saved like that. The questions are shuffled when the session is prepared; a random question is simply the next one. In `preparing` the media are sent, and `Host` calls `Game.begin` when all present players have confirmed them.

`Game.nextChangeAt` says when time alone changes the state; `Host` sets its only timer by it.

## Connecting

1. The GM opens a WebSocket to `/ws/CODE` and registers with a random secret. The secret lets them reclaim the room after a disconnect. A code owned by someone else closes with 4009 and the GM picks a new one.
2. A player opens the same address; the service tells the GM.
3. The GM creates the offer. ICE candidates are exchanged through the service as they appear.
4. When both data channels are open, the player closes the WebSocket and sends `join` with a key or a nickname.

A room is deleted after 24 hours unless the GM is still connected.

## Media

- Every item has a random id and its own key. Players get the encrypted file in advance, and the key only inside the view that allows it to be shown.
- `Game.wantedMedia()` lists the items of the current and the next question (in a tournament only the current one, because the next is not known). `Host` sends whatever a player lacks; the player confirms with `have`.
- A question fragment is a separate image containing only the selected pixels, so the rest of the photo cannot be recovered from it.
- Films are read from the disk and encrypted only when they are to be sent; `prepareGame` keeps the last 4 items. Players release the media of the previous question.
- Files go in 16 KB chunks on their own channel, with limited buffering, so that buzzes are not stuck behind them.

## Trust

Players are untrusted: `parseToGm` drops anything unexpected, and `Game` checks every action. A session code only allows joining; the GM sees everyone who joins and can remove them in the lobby.
