# Project state

What the application does today, and what has been agreed but not built yet. This is a living document: plans may change, and it is updated together with the code. Reasons behind the choices are in the [wiki](wiki/decisions.md).

Last updated: 2026-12-29. Stage: prototype, on the `prototype` branch.

## Where we left off

- The prototype is complete and deployed. The user has tried it as the GM and asked for small changes, all of them done.
- The user joined the deployed game from a phone: Chrome worked; Opera blocked WebRTC and showed the intended advice, and the GM saw the failed attempt.
- No game with friends has been played yet.
- **Next: the quiz editor** (proposed, the user has not confirmed it yet). Start by agreeing on its scope: where question sets are stored on disk, how sets are listed and opened, how a photo fragment is selected, and what is needed before the first usable version.
- The editor is the first feature that needs C#: files and SQLite, and a bridge between the interface and `apps/desktop`. None of this exists yet.

## Overview

| Area | State |
|---|---|
| Session with a code, joining, returning with a key | works |
| Voice questions with photos | works, 3 built-in sample questions |
| Direct connections and encrypted media | works |
| Signalling service and player page | deployed on Cloudflare; the automated game passes through it |
| Joining over the internet | works from a phone in Chrome; a game with several real players not tested yet |
| Quiz editor, question sets, import and export | not started |
| Video and audio questions | not started |
| Multiple choice questions | not started |
| Saving and loading sessions | not started |

## Constants

- One GM and up to 8 players. Voice chat happens outside the game, e.g. on Discord.
- Completely free to run, non-commercial.
- GM: Windows 10/11 application. Players: a desktop web browser. Phones are not required for now.
- Media are never stored on a server. The GM's original files are never modified.

## What works today

### Session
- The GM opens a session and gets a 5-character code and a link for the players.
- In the lobby the GM sets the countdown (1-10 s, default 3) and the lockout after a wrong answer (0-60 s, default 5).
- The countdown runs before every question.
- The GM sees a preview of the players' screen, the question, the full answer, the scores, and who has already downloaded the next question.
- Once the game has started, the GM can correct scores by one point at a time. The GM can remove players in the lobby or after they disconnect.
- Scores are not carried over between sessions.
- A summary appears after the last question. The GM and the players can then return to the start page.
- The GM can end a session at any time, after a confirmation. Players are told that it has ended.
- The whole state is in the memory of the GM's application. Closing it ends the session.

### Players
- A player joins with the session code, a nickname (up to 16 characters, unique in the session) and one of 12 avatars.
- Every player gets a 6-character key. With it they return after a disconnect with the same nickname, avatar and score. The browser remembers the key.
- A new player can join a running game with a score of 0.
- After losing the connection the page keeps trying to reconnect.
- If the browser blocks WebRTC or the connection fails, the player sees advice on what to do.

### Voice questions
1. A player buzzes with the "Zgłaszam się" button or the space bar. The first buzz to reach the GM wins.
2. While a player is answering, everyone else's buzzer is greyed out. There is no queue.
3. The GM marks the answer. A correct one scores and reveals the answer. A wrong one subtracts the penalty, if any, and locks out only that player for a while; the others can buzz immediately.
4. The GM can reveal the answer at any time.

## Agreed, not built yet

### Question types

| Type | Prepared by the GM | Question shown to players | Answer shown to players |
|---|---|---|---|
| Photo | photo, selected fragment (or the whole photo), question, answer | fragment and question text | whole photo and text |
| Video / audio | answer fragment and question fragment on the timeline (may be the same), answer text | question fragment | answer fragment and text |
| Multiple choice | media as above, 2-6 options, one correct | media, question and options | answer media and the correct option highlighted |

### Multiple choice rules
- A choice cannot be changed.
- The default time limit is 20 s. The GM can change it or turn it off.
- Everyone immediately sees player icons next to the chosen options. The correct option is shown only after the reveal.
- Speed is measured from the moment the question appears on the given player's screen.
- Points are a list by order of correct answers, e.g. 4-2-1-0. Further players get the last value.

### Scoring
- Points and penalties are set per question. The default penalty is 0.
- Before a session the GM can review the questions and change their scoring. The change is saved in the session, not in the question set.

### Sessions
- The GM selects one or more question sets, the number of questions and the proportions between sets (equal by default).
- The order is random, or optionally the same as in the set. Questions do not repeat within a session.
- A session can be saved to the GM's disk and loaded later. Players return with their keys.

### Data
- **Question set:** a folder with a SQLite database and trimmed, compressed media, exported and imported as a single ZIP file. It contains no session information.
- **Session:** a separate SQLite file with players, scores, scoring changes, used questions and references to question sets.

## Next steps

1. Quiz editor for photo questions, question sets, export and import.
2. Video and audio with FFmpeg.
3. Multiple choice questions.
4. Saved sessions, several question sets, scoring review.

At any time: a game over the internet with real players. Merge `prototype` into `main` when the user decides it is ready, e.g. after that game.

## Open questions

- Speed with large media and 8 players at the same time.
- Connection with players on home internet.
- If media are too slow for a GM's upload: an encrypted media pack downloaded before the game.
- If direct connections fail for some players: a TURN relay.
