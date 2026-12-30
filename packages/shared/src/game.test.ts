import { beforeEach, describe, expect, it } from "vitest";
import { Game, type Player, type VoiceQuestion } from "./game.ts";
import { decryptMedia, encryptMedia } from "./crypto.ts";
import { parseToGm } from "./protocol.ts";
import { randomCode } from "./ids.ts";

let time = 0;
const question = (n: number): VoiceQuestion => ({
  text: `Question ${n}`, answer: `Secret ${n}`, points: 3, penalty: 1,
  questionMedia: { id: `q${n}`, key: `kq${n}`, kind: "video" }, answerMedia: { id: `a${n}`, key: `ka${n}`, kind: "photo" },
});
let game: Game, ann: Player, bob: Player;
const toQuestion = () => { time += 3000; game.tick(); };

beforeEach(() => {
  time = 1000;
  game = new Game([question(1), question(2)], { countdownSeconds: 3, lockoutSeconds: 5, countdownAfterWrong: false }, () => time);
  ann = game.join({ nick: "Ann" }) as Player;
  bob = game.join({ nick: "Bob" }) as Player;
});

describe("joining", () => {
  it("limits the game to 8 players", () => {
    for (let i = 3; i <= 8; i++) expect(game.join({ nick: `P${i}` })).toBeTypeOf("object");
    expect(game.join({ nick: "P9" })).toBe("full");
  });
  it("rejects invalid and duplicate nicknames", () => {
    expect(game.join({ nick: "  " })).toBe("bad_nick");
    expect(game.join({ nick: "x".repeat(17) })).toBe("bad_nick");
    expect(game.join({ nick: "ann" })).toBe("nick_taken");
  });
  it("restores the nickname and score by key, even in a full game", () => {
    game.adjustScore(ann.id, 7);
    game.disconnect(ann.id);
    for (let i = 3; i <= 8; i++) game.join({ nick: `P${i}` });
    expect(game.join({ key: ann.key.toLowerCase() })).toMatchObject({ id: ann.id, nick: "Ann", score: 7, connected: true });
    expect(game.join({ key: "NOPE22" })).toBe("unknown_key");
  });
});

describe("a voice question", () => {
  beforeEach(() => game.start());

  it("plays a film again only while it is on the screen", () => {
    game.replay();
    expect(game.viewFor(ann.id).replays).toBe(0);
    toQuestion();
    game.replay();
    expect(game.viewFor(ann.id).replays).toBe(1);
    game.buzz(ann.id, 0);
    game.replay();
    game.judge(true);
    game.replay(); // The answer is a photo here.
    expect(game.viewFor(ann.id).replays).toBe(1);
    game.next();
    expect(game.viewFor(ann.id).replays).toBe(0);
  });
  it("can be stopped by the Game Master and continues only on their decision", () => {
    game.togglePause();
    expect(game.paused).toBe(false);
    toQuestion();
    game.togglePause();
    game.buzz(ann.id, 0);
    game.judge(false);
    expect(game.viewFor(bob.id).paused).toBe(true);
    game.replay();
    expect(game.viewFor(bob.id).paused).toBe(false);
    game.togglePause();
    game.reveal();
    expect(game.viewFor(bob.id).paused).toBe(false);
  });
  it("optionally counts down before continuing after a wrong answer", () => {
    game.settings.countdownAfterWrong = true;
    toQuestion();
    game.buzz(ann.id, 0);
    game.judge(false);
    expect(game.viewFor(bob.id)).toMatchObject({ phase: "resuming", countdownMs: 3000, question: { text: "Question 1" }, answer: null });
    expect(game.buzz(bob.id, 0)).toBe(false);
    toQuestion();
    expect(game.phase).toBe("question");
    time += 4999;
    expect(game.buzz(ann.id, 0)).toBe(false);
    time += 1;
    expect(game.buzz(ann.id, 0)).toBe(true);
    game.judge(false);
    game.reveal();
    time += 3000;
    expect(game.tick()).toBe(false);
    expect(game.phase).toBe("reveal");
  });
  it("does not accept a buzz during the countdown", () => {
    expect(game.buzz(ann.id, 0)).toBe(false);
    time += 2999;
    expect(game.tick()).toBe(false);
    time += 1;
    expect(game.tick()).toBe(true);
    expect(game.buzz(ann.id, 0)).toBe(true);
  });
  it("gives the floor only to the first buzz", () => {
    toQuestion();
    expect(game.buzz(bob.id, 0)).toBe(true);
    expect(game.buzz(ann.id, 0)).toBe(false);
    expect(game.answering).toBe(bob.id);
  });
  it("after a wrong answer subtracts points and locks out only that player", () => {
    toQuestion();
    game.buzz(ann.id, 0);
    game.judge(false);
    expect(ann.score).toBe(-1);
    expect(game.viewFor(ann.id).lockedMs).toBe(5000);
    expect(game.viewFor(bob.id).lockedMs).toBe(0);
    expect(game.buzz(ann.id, 0)).toBe(false);
    time += 5000;
    expect(game.buzz(ann.id, 0)).toBe(true);
  });
  it("after a correct answer adds points and reveals", () => {
    toQuestion();
    game.buzz(bob.id, 0);
    game.judge(true);
    game.judge(true);
    expect(bob.score).toBe(3);
    expect(game.phase).toBe("reveal");
  });
  it("ignores a late buzz for the previous question and clears lockouts", () => {
    toQuestion();
    game.buzz(ann.id, 0);
    game.judge(false);
    game.reveal();
    game.next();
    toQuestion();
    expect(game.buzz(bob.id, 0)).toBe(false);
    expect(game.buzz(ann.id, 1)).toBe(true);
  });
  it("ends with a summary after the last question", () => {
    toQuestion(); game.reveal(); game.next();
    toQuestion(); game.reveal(); game.next();
    expect(game.phase).toBe("summary");
    expect(game.wantedMedia()).toEqual([]);
  });
});

it("never leaks hidden information or other players' keys", () => {
  const seen = () => JSON.stringify(game.viewFor(ann.id));
  for (const secret of ["Question 1", "Secret 1", "kq1", "ka1"]) expect(seen()).not.toContain(secret);
  game.start();
  expect(seen()).not.toContain("kq1");
  toQuestion();
  expect(seen()).toContain("kq1");
  for (const secret of ["Secret 1", "ka1", "kq2", bob.key]) expect(seen()).not.toContain(secret);
  game.reveal();
  expect(seen()).toContain("ka1");
  expect(seen()).not.toContain("kq2");
});

it("encrypts media and restores its type", async () => {
  const { key, bytes } = await encryptMedia(new Blob(["picture"], { type: "image/webp" }));
  expect(new TextDecoder().decode(bytes)).not.toContain("picture");
  const blob = await decryptMedia(bytes, key);
  expect([blob.type, await blob.text()]).toEqual(["image/webp", "picture"]);
  await expect(decryptMedia(bytes, (await encryptMedia(new Blob(["x"]))).key)).rejects.toThrow();
});

it("drops malformed player messages", () => {
  for (const raw of ["", "null", "{", '{"t":"judge"}', '{"t":"buzz","question":"0"}', 5]) expect(parseToGm(raw)).toBeNull();
  expect(parseToGm('{"t":"join","nick":5,"have":[1,"a"]}')).toEqual({ t: "join", have: ["a"], key: undefined, nick: undefined, avatar: undefined });
});

it("generates codes without ambiguous characters", () => expect(randomCode(2000)).toMatch(/^[A-HJKMNP-Z2-9]{2000}$/));
