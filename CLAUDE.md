# Snippet Quiz

Quiz game for friends: a Game Master (GM) shows a snippet of a photo, video or sound and up to 8 players guess what it is.

## Rules

- **Never commit or push without asking the user first.** Finish and verify the change, then ask.
- **All files and code are in English**: names, comments, documentation, commit messages. The only exception is text shown in the user interface, which may exist in various languages; for now it is Polish only.
- The user communicates in Polish: reply in Polish.

## Start here

Read these before working on the project:

- [docs/project-state.md](docs/project-state.md): where we left off, what the application does today, what is agreed but not built yet
- [docs/wiki/README.md](docs/wiki/README.md): architecture, decisions with reasons, development notes and pitfalls

Keep them up to date in the same change as the code. When documentation and code disagree, trust the code and fix the documentation.

## Checks before reporting a change as done

```sh
npm run typecheck
npm test
npm run test:library                             # after changes in apps/library
npm run build && npm run e2e                     # whole game, 8 players in Microsoft Edge
npm run e2e:editor                               # after changes in the editor of films and sounds; no window
npm run build:desktop && npm run e2e:desktop     # after changes in apps/desktop, apps/library or the editor; opens windows
```

`npm run e2e` tests the built files, so always build first. Do not stop a signalling service the user has running on port 8787; `e2e` reuses it.
