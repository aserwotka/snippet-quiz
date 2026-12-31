import { afterEach, expect, it, vi } from "vitest";
import { api, ApiError, type Question, type SavedSession } from "./api.ts";
import { distribute, draw, loadSession } from "./sessions.ts";

const question = (id: string, patch: Partial<Question> = {}): Question => ({
  id, type: "photo", name: "", text: "T", answer: "A", points: 1, penalty: 0, photo: "a.webp", crop: { x: 0, y: 0, width: 1, height: 1 }, clip: null, choice: null, level: null, ...patch,
});
const set = (prefix: string, count: number) => ({ name: prefix, level: 2 as const, questions: Array.from({ length: count }, (_, i) => question(`${prefix}${i}`)) });
afterEach(() => { vi.restoreAllMocks(); });

it("splits questions by proportions and fills in for small sets", () => {
  const split = (total: number, ...sets: [available: number, weight: number][]) => distribute(total, sets.map(([available, weight]) => ({ available, weight })));
  expect(split(30, [100, 1], [100, 1], [100, 1])).toEqual([10, 10, 10]);
  expect(split(10, [100, 1], [100, 1], [100, 1])).toEqual([4, 3, 3]);
  expect(split(30, [100, 3], [100, 2], [100, 1])).toEqual([15, 10, 5]);
  // 15 are due from the first set; the missing 9 are split 2 to 1.
  expect(split(30, [6, 3], [100, 2], [100, 1])).toEqual([6, 16, 8]);
  expect(split(30, [100, 1], [4, 1])).toEqual([26, 4]);
  expect(split(99, [3, 5], [2, 1])).toEqual([3, 2]);
  expect(split(1, [5, 1], [5, 9])).toEqual([0, 1]);
  expect(split(5)).toEqual([]);
  expect(split(30, [100, 100 / 3], [100, 100 / 3], [100, 100 / 3])).toEqual([10, 10, 10]);
  expect(split(4, [0, 60], [9, 40])).toEqual([0, 4]);
  for (let total = 0; total <= 40; total++) expect(split(total, [7, 5], [20, 2], [13, 3]).reduce((a, b) => a + b)).toBe(total);
});

it("draws the requested numbers without repetitions or unfinished questions", () => {
  const all = new Set([1, 2, 3] as const);
  const a = set("a", 20), b = set("b", 5);
  a.questions.push(question("draft", { text: "" }));
  for (let i = 0; i < 20; i++) {
    const ids = draw([{ id: "A", set: a, count: 20, levels: all }, { id: "B", set: b, count: 2, levels: all }], true).map((x) => x.question.id);
    expect(new Set(ids).size).toBe(22);
    expect(ids).not.toContain("draft");
  }
  expect(draw([{ id: "A", set: a, count: 2, levels: all }, { id: "B", set: b, count: 1, levels: all }], false).map((x) => x.question.id)).toEqual(["a0", "a1", "b0"]);
  a.questions[4] = question("hard", { level: 3 });
  expect(draw([{ id: "A", set: a, count: 9, levels: new Set([1, 3]) }], true).map((x) => x.question.id)).toEqual(["hard"]);
});

it("continues with the unplayed questions and the scoring of the session", async () => {
  const entry = (set: string, id: string, orderPoints: number[] | null = null) => ({ set, id, points: 9, penalty: 4, orderPoints });
  const choice = { wrong: ["B"], timeLimit: 0, points: [1] };
  const saved: SavedSession = {
    name: "S", code: "ABCDE", secret: "x", completed: 1, tournament: true, players: [], settings: { countdownSeconds: 3, lockoutSeconds: 5, countdownAfterWrong: false },
    questions: [entry("gone", "played"), entry("A", "a0"), entry("A", "removed"), entry("A", "choice", [5, 3]), entry("gone", "x"), entry("A", "changed")],
  };
  vi.spyOn(api, "openSession").mockResolvedValue(saved);
  vi.spyOn(api, "open").mockImplementation(async (id) => {
    if (id !== "A") throw new ApiError(404, "");
    return { name: "A", level: 2, questions: [question("choice", { choice, level: 3 }), question("changed", { choice }), question("a0")] };
  });
  const { plan, missing } = await loadSession("s1");
  expect(missing).toBe(2);
  expect(plan.items.map((i) => i.level)).toEqual([2, 3, 2]);
  expect(plan.items.map(({ question: q }) => [q.id, q.points, q.penalty, q.choice?.points])).toEqual([["a0", 9, 4, undefined], ["choice", 9, 4, [5, 3]], ["changed", 1, 0, [1]]]);
});
