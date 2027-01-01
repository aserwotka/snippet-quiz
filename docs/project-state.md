# Project state

What the application does today, and what has been agreed but not built yet. This is a living document: plans may change, and it is updated together with the code. Reasons behind the choices are in the [wiki](wiki/decisions.md).

Last updated: 2026-12-30. Stage: prototype, on the `prototype` branch.

## Where we left off

- First real game on 2026-12-29/30: the GM and 2 players over the internet, photo questions. Everything worked, except the editor slowing down while a selection was dragged; the cause (constant saving) is fixed.
- Video and audio questions are deployed and the user is happy with them. Their remarks of 2026-12-30 are built and deployed: dropping films onto a question, recovering from player errors in the fragment editor, cutting in the background, separate coloured timelines, a cover and a sound when someone buzzes, stopping and restarting a film by the GM, an optional countdown after a wrong answer.
- After every change of the protocol the player page must be deployed and the application rebuilt together.
- Multiple choice questions are built, tested and deployed; the user has not tried them yet.
- Saved sessions, several question sets in a session, changing the scoring for one session, and penalties in multiple choice are built, tested and deployed; the user has not tried them yet.
- One scoring for all sets works too.
- Difficulty levels are built and tested; the user has not tried them yet.
- The tournament mode and proportions between sets were built, tested and deployed on 2026-12-30.
- Remarks of 2026-12-31 after trying the application are built, tested and deployed: the answer after voting appears by itself, one bar with handles for the proportions, choosing levels in each set, a level set by hand always visible in the list of questions.
- Everything the user has asked for so far is built. Next: a game with real players, then including FFmpeg with the application.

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
| Saving and continuing sessions, several sets, scoring of a session | works; not yet used with real players |

## Constants

- One GM and up to 8 players. Voice chat happens outside the game, e.g. on Discord.
- Completely free to run, non-commercial.
- GM: Windows 10/11 application. Players: a desktop web browser. Phones are not required for now.
- Media are never stored on a server. The GM's original files are never modified.

## What works today

### Question sets
- The start page lists the sets: play, edit, export, remove; create and import.
- Sets are folders in `%USERPROFILE%\Snippet-Quiz`. Folder names have no spaces.
- A question has a photo with a selected rectangle, or fragments of a film or a recording, and a text, an answer, points and a penalty, and optionally a name that only the GM sees in the list. Unfinished questions are kept but left out of the game; the GM is told about them when preparing a session. The penalty is off (0) in every new question.
- Every question has a difficulty level: its own, or the level of the set (easy unless changed). The GM sees it in the editor, when changing the scoring of a session and during the game; players do not.
- A photo is copied into the set, reduced to 1920 px on the longer side with its proportions kept. The original file is only read.
- Files are chosen with a button or dropped onto the question.
- For a film or a recording the GM chooses a question fragment and an answer fragment, or one for both, each up to 120 s. They are cut out in the background, so other questions can be edited meanwhile, reduced to at most 720p and stored in the set. They can be changed later while the original file is in its place.
- Changes are saved automatically, also when the window is closed right after a change.
- A set is exported to one ZIP file. An imported set is always added as a new one.
- A removed set goes to the Windows recycle bin. Replaced photos and fragments stay in the set's folder but are not exported.

### Session
- The GM presses "Graj" next to a set and prepares a session: which sets, how many questions in total and in what proportions (one bar with handles between the sets, equal by default; what a set cannot give is split between the others by their proportions), which levels are taken from each set or from all of them at once,, and the kind of game: an ordinary one, in random order (default) or as in the sets, from the first question, or a tournament. Questions do not repeat within a session.
- One scoring for all sets, per difficulty level, set with "Punktacja" on the start page and on by default (table below). It is applied to the questions of every new session; what is written in the sets stays there but is not used, and the editor does not show it. When it is turned off, the scoring of the questions is used and these values are given only to new questions, by the level of the set.
- Before opening the session the GM can change points and penalties of the drawn questions, also one penalty for all. This is saved in the session, never in the sets.
- After opening the GM gets a 5-character code and a link for the players.
- In the lobby the GM sets the countdown (1-10 s, default 3) and the lockout after a wrong answer (0-60 s, default 5).
- The countdown runs before every question and, if the GM turns it on, also before continuing after a wrong answer. The question stays on the screen then, and the lockout is counted from the end of the countdown.
- The GM sees a preview of the players' screen, the question, the full answer, the scores, and who has already downloaded the next question.
- Once the game has started, the GM can correct scores by one point at a time. The GM can remove players in the lobby or after they disconnect.
- A summary appears after the last question. The GM and the players can then return to the start page.
- The GM can end a session at any time, after a confirmation. Players are told that it has ended.
- The session is saved automatically from the moment the first player joins, after every change of the scores. After a crash at most the current question is lost.
- Saved sessions are listed on the start page with the scores. The GM can continue an unfinished one. Finished ones are listed separately at the bottom ("Zakończone sesje"), only as a record of the scores. Both can be removed (to the Windows recycle bin).
- A continued session starts in the lobby. An interrupted question is asked again from the beginning, and its penalties are taken back. The code and the link stay the same, players keep nicknames, avatars and scores, and new ones can join. The GM sees the keys of absent players.
- Questions removed or made unfinished since then are left out after a warning.

### Players
- A player joins with the session code, a nickname (up to 16 characters, unique in the session) and one of 12 avatars.
- Every player gets a 6-character key. With it they return after a disconnect with the same nickname, avatar and score. The browser remembers the key.
- A new player can join a running game with a score of 0.
- After losing the connection the page keeps trying to reconnect.
- If the browser blocks WebRTC or the connection fails, the player sees advice on what to do.

| Level | Kto pierwszy | Głosowanie | Penalty |
|---|---|---|---|
| Łatwy | 10 | 10, 5, 3, 2, 1, 0 | 0 |
| Średni | 20 | 20, 10, 5, 3, 2, 0 | 0 |
| Trudny | 30 | 30, 15, 8, 4, 2, 0 | 0 |

### Tournament
1. The questions of the session are chosen as usual, always at random. The first one is drawn.
2. Whoever answers correctly, the fastest one after "Głosowanie", chooses the set and the level of the next question or presses "Losowe pytanie". There are 20 s for it; then the question is drawn. It is also drawn when nobody was right, when the winner is disconnected, or when only one set with one level is left.
3. Everyone sees the board: the sets, the three levels in each and how many questions remain. Exhausted levels and sets are greyed out. The GM can choose for the player.
4. The next question is not known in advance, so its media are sent after the choice. The countdown starts when everyone present has them; the GM can start without waiting.
5. The tournament ends when the questions run out. After continuing a saved tournament the first question is drawn (or the interrupted one asked again).

### Voice questions ("Kto pierwszy" in the editor)
1. A player buzzes with the "Zgłaszam się" button or the space bar. The first buzz to reach the GM wins.
2. A sound is played, and the question is dimmed under a large "Odpowiada: nick". Everyone else's buzzer is greyed out. There is no queue.
3. The GM marks the answer. A correct one scores and reveals the answer. A wrong one subtracts the penalty, if any, and locks out only that player for a while; the others can buzz immediately (or after the optional countdown).
4. The GM can reveal the answer at any time.
5. A film or a sound starts by itself, stops while someone is answering and continues after a wrong answer. The GM can stop it, continue it and play it from the beginning. Everyone sets their own volume, also of the buzz signal.

### Multiple choice questions ("Głosowanie" in the editor)
1. A question has 2-6 options, one correct, and optionally a photo, a film or a sound. The options are shuffled in every game, in the same order for everyone.
2. Players choose with the mouse or the keys 1-6. A choice is final, and everyone sees at once who chose what.
3. The time limit is set per question: 20 s by default, 5-600 s or none. It starts when the question appears, also when there is a film.
4. The correct option appears by itself when the time is up or everyone present has chosen; the GM can also reveal it earlier. The GM starts the next question.
5. Points are a list by the order of correct answers, 10, 5, 3, 2, 1, 0 by default; further players get the last value. A wrong choice costs the penalty of the question, off by default; no choice costs nothing.
6. The order is decided by the time on each player's own screen, so a slow connection does not matter. After returning during a question the GM's clock is used.

## Next steps

1. Downloading FFmpeg by the application when it is first needed (a fixed version with a checked hash, after asking the GM), and a package that runs without building.
2. Sorting of the sessions on the start page (asked for on 2026-12-31, for later).

### Requested on 2027-01-01, agreed, not built yet
In this order:

1. **New names of the question kinds**: "Pytanie otwarte" instead of "Kto pierwszy", "Pytanie quizowe" instead of "Głosowanie".
2. **Trivia**: an optional text in a question, shown to players with the answer.
3. **"Zgadnij liczbę" (guess the number)**, a kind of question: the GM sets the range and the answer, which must be within it. Players have a slider and a field that follow each other. Points go to the closest, the next closest and so on, set by the GM like in "Pytanie quizowe"; in a tie the faster one is higher.
4. **Gradual reveal of a photo**, optional, hidden in advanced settings. Either smoothly from the starting area to a chosen final area, possibly further, or in steps, each with its own area and time. It stops while someone answers; an early answer is not worth more. Areas not shown yet must not reach players in a readable form.
5. **Game mode "1 z 10"**: players have 3 lives by default. Whoever answers correctly chooses who answers next, also themselves. 15 s for an answer by default; both are set by the GM before the game. It ends when one player is left or the questions run out.
6. **Game mode "Licytacja" (auction)**: 100 points for everyone by default. A category (a set with a level) is drawn and players bid their points for the right to answer, for 10 s by default; a higher bid does not extend the time. Correct: the stake comes back with as much again. Wrong: the stake is lost. The first player to bid everything answers at once. A question without bids is not used again. A player with 0 points is out.

At any time: a game with films and more players. Merge `prototype` into `main` when the user decides it is ready, e.g. after that game.

## Open questions

- Size of question sets. Estimates, not measured: 0.2-0.5 MB per photo. Films are limited to about 2 Mb/s, so at most 8 MB per 30 s.
- Speed with large media and 8 players at the same time.
- Whether everyone can connect: 2 players could, more have not tried.
- If media are too slow for a GM's upload: an encrypted media pack downloaded before the game.
- If direct connections fail for some players: a TURN relay.
