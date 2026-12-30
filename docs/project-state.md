# Project state

What the application does today, and what has been agreed but not built yet. This is a living document: plans may change, and it is updated together with the code. Reasons behind the choices are in the [wiki](wiki/decisions.md).

Last updated: 2026-12-30. Stage: prototype, on the `prototype` branch.

## Where we left off

- First real game on 2026-12-29/30: the GM and 2 players over the internet, photo questions. Everything worked, except the editor slowing down while a selection was dragged; the cause (constant saving) is fixed.
- Video and audio questions are deployed and the user is happy with them. Their remarks of 2026-12-30 are built and deployed: dropping films onto a question, recovering from player errors in the fragment editor, cutting in the background, separate coloured timelines, a cover and a sound when someone buzzes, stopping and restarting a film by the GM, an optional countdown after a wrong answer.
- After every change of the protocol the player page must be deployed and the application rebuilt together.
- Multiple choice questions are built, tested and deployed; the user has not tried them yet.
- Next: remarks on them, then saved sessions with several question sets.

## Overview

| Area | State |
|---|---|
| Session with a code, joining, returning with a key | works |
| Voice questions with photos, films and sounds | works; films not yet played over the internet |
| Direct connections and encrypted media | works |
| Signalling service and player page | deployed on Cloudflare; the automated game passes through it |
| Joining over the internet | works; played with 2 real players, not yet with more |
| Quiz editor, export and import | works |
| Multiple choice questions | works; not yet played with real players |
| Saving and loading sessions | not started |

## Constants

- One GM and up to 8 players. Voice chat happens outside the game, e.g. on Discord.
- Completely free to run, non-commercial.
- GM: Windows 10/11 application. Players: a desktop web browser. Phones are not required for now.
- Media are never stored on a server. The GM's original files are never modified.

## What works today

### Question sets
- The start page lists the sets: play, edit, export, remove; create and import.
- Sets are folders in `%USERPROFILE%\Snippet-Quiz`. Folder names have no spaces.
- A question has a photo with a selected rectangle, or fragments of a film or a recording, and a text, an answer, points and a penalty, and optionally a name that only the GM sees in the list. Unfinished questions are kept but left out of the game; the GM is warned about them before playing.
- A photo is copied into the set, reduced to 1920 px on the longer side with its proportions kept. The original file is only read.
- Files are chosen with a button or dropped onto the question.
- For a film or a recording the GM chooses a question fragment and an answer fragment, or one for both, each up to 120 s. They are cut out in the background, so other questions can be edited meanwhile, reduced to at most 720p and stored in the set. They can be changed later while the original file is in its place.
- Changes are saved automatically, also when the window is closed right after a change.
- A set is exported to one ZIP file. An imported set is always added as a new one.
- A removed set goes to the Windows recycle bin. Replaced photos and fragments stay in the set's folder but are not exported.

### Session
- The GM starts a session from a set and gets a 5-character code and a link for the players.
- In the lobby the GM sets the countdown (1-10 s, default 3) and the lockout after a wrong answer (0-60 s, default 5).
- The countdown runs before every question and, if the GM turns it on, also before continuing after a wrong answer. The question stays on the screen then, and the lockout is counted from the end of the countdown.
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
2. A sound is played, and the question is dimmed under a large "Odpowiada: nick". Everyone else's buzzer is greyed out. There is no queue.
3. The GM marks the answer. A correct one scores and reveals the answer. A wrong one subtracts the penalty, if any, and locks out only that player for a while; the others can buzz immediately (or after the optional countdown).
4. The GM can reveal the answer at any time.
5. A film or a sound starts by itself, stops while someone is answering and continues after a wrong answer. The GM can stop it, continue it and play it from the beginning. Everyone sets their own volume, also of the buzz signal.

### Multiple choice questions
1. A question has 2-6 options, one correct, and optionally a photo, a film or a sound. The options are shuffled in every game, in the same order for everyone.
2. Players choose with the mouse or the keys 1-6. A choice is final, and everyone sees at once who chose what.
3. The time limit is set per question: 20 s by default, 5-600 s or none. It starts when the question appears, also when there is a film.
4. Choosing ends when the time is up or everyone present has chosen. The GM then reveals the correct option; until then nobody sees it.
5. Points are a list by the order of correct answers, e.g. 4, 2, 1, 0; further players get the last value. There is no penalty.
6. The order is decided by the time on each player's own screen, so a slow connection does not matter. After returning during a question the GM's clock is used.

## Agreed, not built yet

### Scoring
- Before a session the GM can review the questions and change their scoring. The change is saved in the session, not in the question set.

### Sessions
- The GM selects one or more question sets, the number of questions and the proportions between sets (equal by default).
- The order is random, or optionally the same as in the set. Questions do not repeat within a session.
- A session can be saved to the GM's disk and loaded later. Players return with their keys.

### Data
- **Session:** a separate SQLite file with players, scores, scoring changes, used questions and references to question sets.

## Next steps

1. Saved sessions, several question sets, scoring review.

At any time: a game with films and more players. Before giving the application to other people: include FFmpeg with it (now it must be installed separately). Merge `prototype` into `main` when the user decides it is ready, e.g. after that game.

## Open questions

- Size of question sets. Estimates, not measured: 0.2-0.5 MB per photo. Films are limited to about 2 Mb/s, so at most 8 MB per 30 s.
- Speed with large media and 8 players at the same time.
- Whether everyone can connect: 2 players could, more have not tried.
- If media are too slow for a GM's upload: an encrypted media pack downloaded before the game.
- If direct connections fail for some players: a TURN relay.
