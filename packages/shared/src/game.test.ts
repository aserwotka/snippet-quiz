import { beforeEach, describe, expect, it } from "vitest";
import { Game, type Player, type Question } from "./game.ts";
import { decryptMedia, encryptMedia } from "./crypto.ts";
import { parseToGm } from "./protocol.ts";
import { randomCode } from "./ids.ts";

let time = 0;
const question = (n: number): Question => ({
  text: `Question ${n}`, answer: `Secret ${n}`, points: 3, penalty: 1,
  questionMedia: { id: `q${n}`, key: `kq${n}`, kind: "video" }, answerMedia: { id: `a${n}`, key: `ka${n}`, kind: "photo" },
  choice: null,
  topic: { setId: "s", set: "Set", level: 1 },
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

describe("a multiple choice question", () => {
  let cid: Player;
  const start = (limitSeconds = 20, points = [4, 2, 1]) => {
    const choice: Question = { ...question(1), penalty: 0, questionMedia: null, answerMedia: null, choice: { options: ["A", "B", "C"], correct: 1, limitSeconds, points } };
    game = new Game([choice, question(2)], { countdownSeconds: 3, lockoutSeconds: 5, countdownAfterWrong: false }, () => time);
    [ann, bob, cid] = ["Ann", "Bob", "Cid"].map((nick) => game.join({ nick }) as Player) as [Player, Player, Player];
    game.start();
    toQuestion();
  };
  const scores = () => [ann, bob, cid].map((p) => p.score);

  it("gives points by the time on the players' own screens", () => {
    start();
    time += 3000;
    expect(game.choose(ann.id, 0, 1, 2900)).toBe(true);
    expect(game.choose(bob.id, 0, 1, 2500)).toBe(true); // Arrived later, but was faster.
    expect(game.phase).toBe("question");
    expect(scores()).toEqual([0, 0, 0]);
    expect(game.choose(cid.id, 0, 2, 1000)).toBe(true);
    expect(game.phase).toBe("reveal"); // At once, because everyone has chosen.
    expect(scores()).toEqual([2, 4, 0]);
    game.reveal();
    expect(scores()).toEqual([2, 4, 0]);
    expect(game.viewFor(ann.id).choice).toMatchObject({ correct: 1, gains: [{ id: bob.id, points: 4 }, { id: ann.id, points: 2 }] });
    game.next();
    expect(game.viewFor(ann.id)).toMatchObject({ mode: "voice", choice: null });
  });
  it("shows choices at once, but the correct option only after the reveal", () => {
    start();
    game.choose(ann.id, 0, 1, 0);
    const view = game.viewFor(bob.id);
    expect(view.choice).toEqual({ options: ["A", "B", "C"], picks: [{ id: ann.id, option: 1 }], limitMs: 20_000, correct: null, gains: [] });
    expect(JSON.stringify(view)).not.toContain("Secret");
  });
  it("accepts only one valid choice and no buzzing", () => {
    start();
    expect(game.buzz(ann.id, 0)).toBe(false);
    for (const option of [-1, 3, 0.5]) expect(game.choose(ann.id, 0, option, 0)).toBe(false);
    expect(game.choose(ann.id, 1, 1, 0)).toBe(false);
    expect(game.choose(ann.id, 0, 0, 0)).toBe(true);
    expect(game.choose(ann.id, 0, 1, 0)).toBe(false);
    game.reveal();
    expect(game.choose(bob.id, 0, 1, 0)).toBe(false);
    expect(scores()).toEqual([0, 0, 0]);
  });
  it("shows the answer when the time is up", () => {
    start(10);
    time += 10_400;
    expect(game.tick()).toBe(false);
    expect(game.choose(ann.id, 0, 1, 9990)).toBe(true); // Sent in time, delayed on the way.
    time += 100;
    expect(game.tick()).toBe(true);
    expect(game.phase).toBe("reveal");
    expect(scores()).toEqual([4, 0, 0]);
    expect(game.choose(bob.id, 0, 1, 0)).toBe(false);
    start(0);
    expect(game.nextChangeAt).toBe(null);
    expect(game.viewFor(ann.id).choice!.limitMs).toBe(null);
  });
  it("does not believe impossible times or times after returning", () => {
    start();
    time += 8000;
    game.choose(ann.id, 0, 1, 7000);
    game.disconnect(bob.id);
    game.join({ key: bob.key });
    game.choose(bob.id, 0, 1, 10);
    game.choose(cid.id, 0, 1, 10); // Counted as 6000 ms.
    expect(scores()).toEqual([2, 1, 4]);
  });
  it("does not wait for players who left", () => {
    start();
    game.disconnect(cid.id);
    game.choose(ann.id, 0, 0, 0);
    game.choose(bob.id, 0, 0, 0);
    expect(game.phase).toBe("reveal");
  });
});

describe("a penalty in a multiple choice question", () => {
  it("is subtracted after the reveal, only from players who chose wrong", () => {
    const choice: Question = { ...question(1), penalty: 2, choice: { options: ["A", "B"], correct: 0, limitSeconds: 0, points: [3] } };
    game = new Game([choice], { countdownSeconds: 3, lockoutSeconds: 5, countdownAfterWrong: false }, () => time);
    [ann, bob] = ["Ann", "Bob"].map((nick) => game.join({ nick }) as Player) as [Player, Player];
    const cid = game.join({ nick: "Cid" }) as Player;
    game.start();
    toQuestion();
    game.choose(ann.id, 0, 0, 0);
    game.choose(bob.id, 0, 1, 0);
    expect(bob.score).toBe(0);
    game.reveal();
    expect([ann.score, bob.score, cid.score]).toEqual([3, -2, 0]);
    expect(game.viewFor(ann.id).choice!.gains).toEqual([{ id: ann.id, points: 3 }, { id: bob.id, points: -2 }]);
  });
});

describe("a saved session", () => {
  const settings = { countdownSeconds: 3, lockoutSeconds: 5, countdownAfterWrong: false };

  it("asks an interrupted question again, without its penalties", () => {
    game.start();
    toQuestion();
    game.buzz(ann.id, 0);
    game.judge(true);
    expect(game.progress).toMatchObject({ completed: 1, players: [{ nick: "Ann", score: 3 }, { nick: "Bob", score: 0 }] });
    game.next();
    toQuestion();
    game.buzz(ann.id, 1);
    game.judge(false);
    game.adjustScore(bob.id, 1);
    expect(ann.score).toBe(2);
    const { progress } = game;
    expect(progress).toMatchObject({ completed: 1, players: [{ nick: "Ann", score: 3 }, { nick: "Bob", score: 1 }] });

    const again = new Game([question(2)], settings, () => time, progress);
    expect(again.viewFor("")).toMatchObject({ phase: "lobby", number: 2, total: 2 });
    expect(again.players.every((p) => !p.connected)).toBe(true);
    expect(again.join({ key: ann.key })).toMatchObject({ id: ann.id, nick: "Ann", score: 3, connected: true });
    expect(again.join({ nick: "bob" })).toBe("nick_taken");
    expect(again.wantedMedia()).toEqual(["q2", "a2"]);
    again.start();
    time += 3000;
    again.tick();
    expect(again.buzz(ann.id, 0)).toBe(false);
    expect(again.buzz(ann.id, 1)).toBe(true);
    again.judge(false);
    again.reveal();
    expect(again.progress).toMatchObject({ completed: 2, players: [{ score: 2 }, { score: 1 }] });
    again.next();
    expect(again.phase).toBe("summary");
    expect(again.progress.completed).toBe(2);
  });
});

describe("a tournament", () => {
  const from = (n: number, set: string, level: 1 | 2 | 3): Question => ({ ...question(n), topic: { setId: set, set: `Set ${set}`, level } });
  const start = (...questions: Question[]) => {
    game = new Game(questions, { countdownSeconds: 3, lockoutSeconds: 5, countdownAfterWrong: false, tournament: true }, () => time);
    [ann, bob] = ["Ann", "Bob"].map((nick) => game.join({ nick }) as Player) as [Player, Player];
    game.start();
    toQuestion();
  };
  const win = (player: Player) => { game.buzz(player.id, game.index); game.judge(true); game.next(); };

  it("lets the winner choose the set and the level", () => {
    start(from(1, "b", 1), from(2, "b", 1), from(3, "a", 3), from(4, "a", 3));
    expect(game.viewFor(ann.id)).toMatchObject({ topic: { set: "Set b", level: 1 }, board: null });
    expect(game.wantedMedia()).toEqual(["q1", "a1"]);
    win(ann);
    const view = game.viewFor(bob.id);
    expect(view).toMatchObject({ phase: "choosing", number: 2, question: null, topic: null, mode: "voice" });
    expect(view.board).toEqual({ sets: [{ name: "Set a", left: [0, 0, 2] }, { name: "Set b", left: [1, 0, 0] }], chooser: ann.id, choosingMs: 20_000 });
    expect(JSON.stringify(view)).not.toContain("Question");
    expect(game.wantedMedia()).toEqual([]);
    expect(game.pick(bob.id, { set: 0, level: 3 })).toBe(false);
    expect(game.pick(ann.id, { set: 0, level: 1 })).toBe(false);
    expect(game.pick(ann.id, { set: 7, level: 1 })).toBe(false);
    expect(game.pick(ann.id, { set: 0, level: 3 })).toBe(true);
    expect(game.phase).toBe("preparing");
    expect(game.question.text).toBe("Question 3");
    expect(game.wantedMedia()).toEqual(["q3", "a3"]);
    expect(game.order.map((q) => q.text)).toEqual(["Question 1", "Question 3", "Question 2", "Question 4"]);
    game.begin();
    toQuestion();
    expect(game.buzz(bob.id, 1)).toBe(true);
    expect(game.progress.completed).toBe(1);
  });
  it("draws when nobody was right, time is up, or nothing is left to choose from", () => {
    start(from(1, "a", 1), from(2, "a", 1), from(3, "b", 2), from(4, "b", 2), from(5, "b", 2));
    game.reveal();
    game.next();
    expect([game.phase, game.question.text]).toEqual(["preparing", "Question 2"]);
    game.begin();
    toQuestion();
    win(bob); // Only one set with one level is left.
    expect([game.phase, game.question.text]).toEqual(["preparing", "Question 3"]);

    start(from(1, "a", 1), from(2, "a", 1), from(3, "b", 2));
    win(bob);
    time += 19_999;
    expect(game.tick()).toBe(false);
    time += 1;
    expect(game.tick()).toBe(true);
    expect([game.phase, game.question.text]).toEqual(["preparing", "Question 2"]);
    game.begin();
    toQuestion();
    win(ann);
    game.begin();
    toQuestion();
    win(ann);
    expect(game.phase).toBe("summary");
  });
  it("does not wait for a winner who left, and the Game Master can choose for anyone", () => {
    start(from(1, "a", 1), from(2, "a", 1), from(3, "b", 2), from(4, "b", 3));
    game.buzz(ann.id, 0);
    game.judge(true);
    game.disconnect(ann.id);
    game.next();
    expect(game.phase).toBe("preparing");
    game.begin();
    toQuestion();
    win(bob);
    expect(game.pick(null, { set: 1, level: 3 })).toBe(true);
    expect(game.question.text).toBe("Question 4");
    start(from(1, "a", 1), from(2, "a", 1), from(3, "b", 2));
    win(bob);
    game.remove(bob.id);
    expect(game.phase).toBe("preparing");
  });
  it("after voting the fastest correct player chooses", () => {
    start({ ...from(1, "a", 1), choice: { options: ["A", "B"], correct: 0, limitSeconds: 0, points: [2] } }, from(2, "a", 1), from(3, "b", 2));
    time += 3000;
    game.choose(ann.id, 0, 0, 2900);
    game.choose(bob.id, 0, 0, 2000);
    game.next();
    expect(game.chooser).toBe(bob.id);
  });
  it("accepts only well formed choices", () => {
    expect(parseToGm('{"t":"pick","question":1,"cell":{"set":0,"level":3}}')).toEqual({ t: "pick", question: 1, cell: { set: 0, level: 3 } });
    expect(parseToGm('{"t":"pick","question":1,"cell":null}')).toEqual({ t: "pick", question: 1, cell: null });
    for (const cell of ['{"set":0,"level":4}', '{"set":"0","level":1}', "5", '"x"', "{}"]) expect(parseToGm(`{"t":"pick","question":1,"cell":${cell}}`)).toBe(null);
    expect(parseToGm('{"t":"pick","question":1}')).toBe(null);
  });
});
