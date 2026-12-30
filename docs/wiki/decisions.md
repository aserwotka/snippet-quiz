# Decisions

Status as of 2026-12-30.

| Decision | Reason |
|---|---|
| The GM's computer is the server | Media may be copyrighted and must not be stored on a server; the game must be free to run |
| WebRTC between the GM and players | Works without opening ports, including behind CGNAT |
| Players use a browser | Nothing to install or update; always the same version as the service |
| GM uses a Windows application | Needs local files and FFmpeg, and must run while minimised |
| Game rules in TypeScript, not C# | WebRTC runs in the WebView; keeping the rules next to it avoids a second protocol. C# will take over files, FFmpeg and SQLite |
| Cloudflare Workers + Durable Objects, free plan | One account for hosting and signalling, 100,000 requests a day; over the limit it fails instead of charging |
| The countdown precedes every question | From the original requirements |
| The first buzz to arrive wins | Simple and immediate; a slower connection loses only a fraction of a second |
| Question sets in `%USERPROFILE%\Snippet-Quiz` | Documents are often uploaded by OneDrive; media should stay on the disk. No spaces in paths, as the user asked |
| The whole photo is stored with the position of the fragment | The selection can be corrected later. Players still receive a separate, cut image |
| Requests intercepted in WebView2 instead of a local web server | No open port, and the interface uses ordinary `fetch` |
| The library never erases files permanently | A mistake must not destroy the user's work; the cost is some disk space |
| Version 1 of the set format is not read, later ones are | The user agreed to drop version 1. Version 2 contains real sets, so it is upgraded with the next save |
| Fragments are cut when chosen, not during the game | Players get small files in one format, and the original may be moved |
| H.264 and AAC in MP4, at most 720p, 30 fps, 2 Mb/s | Works in all browsers; the GM's upload is shared by 8 players |
| The time of a choice is measured by the player's page | Fair to slow connections. The page could lie, but the difference is limited to 2 s, and friends play |
| The uniform scoring is applied to sessions, not written into the sets | Turning it off brings the previous scoring back, and the user's sets are never changed in bulk |
| An interrupted question is asked again | Agreed with the user. Nobody has received points for it, and its penalties are taken back |
| Saving starts with the first player | Trying out a set alone does not fill the list of sessions |
| Hidden penalties of set format 4 are read as 0 | They were stored in multiple choice questions but neither shown nor used, and the user wants penalties off by default |
| In a tournament the countdown waits for the media | The next question depends on a choice. Sending candidates in advance would multiply the GM's upload; to be reconsidered if films take too long |
| FFmpeg will be downloaded when needed, not shipped (agreed 2026-12-30) | About 120 MB that many GMs never need, and the author's own release keeps the GPL obligations simple |
| FFmpeg as a separate program | Reads practically every format; looked up in the folder `ffmpeg` next to the application, then in PATH |
| Unfinished questions are skipped after a warning | A half-prepared set can still be played |
| MIT licence | Chosen by the user |

## Rejected or postponed

| Idea | Reason |
|---|---|
| Port forwarding as the main solution | Impossible behind CGNAT |
| Cloudflare Quick Tunnel | Three attempts, the address never became reachable; intended only for testing. Cloudflare's CDN terms also restrict serving video |
| localhost.run tunnel | Works, but the free tier delayed requests by about 5 s |
| VPN such as Radmin | Every player would have to install it |
| Media on cloud storage (R2, B2) | Accounts needed, and conflicts with not storing media on a server |
| Firebase, Supabase, PeerJS Cloud | More than needed, projects paused after a week without use, or no stated limits, respectively |
| Trystero (public relays) | Good fallback if Cloudflare becomes a problem: no account, but no guarantees either |
| TURN relay | Postponed until a real player cannot connect. Cloudflare includes 1,000 GB a month, then charges |
| Encrypted media pack downloaded before the game | Postponed until uploading during the game proves too slow |

## Connection test, 2026-12-28

A separate test page, before the prototype existed; GM behind CGNAT:

- Chrome on Android over 5G: direct connection, 10 MB in 10 s (8.4 Mb/s), 41 ms round trip.
- Opera on Android: no ICE candidates at all, so WebRTC was blocked by the browser. This is why `Peer` distinguishes `blocked` from `unreachable`.
- Not tested: home internet, several players at once.
