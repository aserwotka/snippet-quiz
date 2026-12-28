# Snippet Quiz: requirements

Status: accepted on 2026-12-28.

## 1. Assumptions

- One Game Master (GM) and up to 8 players. Voice chat happens outside the game, e.g. on Discord.
- The solution is completely free to run and non-commercial.
- GM: standalone application for Windows 10/11. Players: a desktop web browser. Phones are not required for now.
- The user interface is in Polish. Everything else in the repository (code, comments, documentation, commit messages) is in English.
- Media are never stored on a server. The GM's original files are never modified.

## 2. Question types

| Type | Prepared by the GM | Question shown to players | Answer shown to players |
|---|---|---|---|
| Photo | photo, selected fragment (or the whole photo), question, answer | fragment and question text | whole photo and text |
| Video / audio | answer fragment and question fragment on the timeline (may be the same), answer text | question fragment | answer fragment and text |
| Multiple choice | media as above, 2-6 options, one correct | media, question and options | answer media and the correct option highlighted |

## 3. Voice questions

1. A player clicks the buzzer ("Zgłaszam się"). The first buzz to reach the GM wins.
2. While a player is answering, the buzzer is greyed out for everyone else. There is no queue.
3. The GM marks the answer as correct or wrong.
4. After a wrong answer the other players can buzz immediately, while this player is locked out for a while. The GM sets the lockout length in seconds for the whole session.
5. The GM can reveal the answer at any time, e.g. when nobody is going to guess.

## 4. Multiple choice questions

- A choice cannot be changed.
- The default time limit is 20 s. The GM can change it or turn it off.
- Everyone immediately sees player icons next to the chosen options. The correct option is shown only after the reveal.
- Speed is measured from the moment the question appears on the given player's screen.

## 5. Scoring

- A voice question has a single point value.
- A multiple choice question has a list of values by order of correct answers, e.g. 4-2-1-0. Any further players get the last value.
- Negative points are set per question and default to 0.
- Before a session the GM can review the questions and change their scoring. The change is saved in the session, not in the question set.
- The GM can correct a player's score manually at any time.

## 6. Session

- The GM selects one or more question sets, the number of questions and the proportions between sets, e.g. 70% films and 30% games. The default is an equal split.
- The order is random, or optionally the same as in the set. Questions do not repeat within a session.
- A summary screen appears after the last question.
- The start is preceded by a countdown from a value between 1 and 10, 3 by default.
- The GM always sees the question, the full answer, the scores and what the players currently see.
- A session can be saved to the GM's disk and loaded later.

## 7. Players

- A player joins with a session code and picks a nickname (limited length) and an avatar offered by the game.
- The whole game state, including scores, is kept by the GM. A player only holds their own key.
- After a disconnect, a player returns with the same key and recovers their nickname, avatar and score. The browser remembers the key; it can also be typed in manually.
- A new player can join a running game with a score of 0.

## 8. Data

- **Question set:** a folder with a SQLite database and trimmed, compressed media. Exported and imported as a single ZIP file. It contains no session information.
- **Session:** a separate SQLite file with players, scores, scoring changes, used questions and references to question sets.

## 9. Connection and media

- The game and its media go directly between the GM and the players (WebRTC).
- The player page is on free hosting and contains no questions or media. A small signalling service only helps to establish the connection.
- Media are sent one question ahead. The question fragment is a separate, trimmed file.
- Answer media are sent encrypted, and the key is sent only on reveal.
- The lobby checks each player's connection and suggests a fix when a browser or VPN blocks WebRTC.
- Later, if needed: an encrypted media pack downloaded before the game.

## 10. Technology

- GM application: C# / .NET 10, React + TypeScript interface, FFmpeg, SQLite.
- Player page: React + TypeScript.
- Signalling service and player page hosting: Cloudflare Workers with Durable Objects, free plan.

## 11. Open points

- Speed with 8 players at the same time.
- Connection with a player on home internet (so far tested over 5G in Chrome).
