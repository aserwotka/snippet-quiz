import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Question } from "./api.ts";
import { DEFAULT_SCORING, readScoring, saveScoring, scored } from "./scoring.ts";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const voice: Question = { id: "v", type: "photo", name: "", text: "T", answer: "A", points: 1, penalty: 2, photo: "a.webp", crop: { x: 0, y: 0, width: 1, height: 1 }, clip: null, choice: null, level: null };
const vote: Question = { ...voice, choice: { wrong: ["B"], timeLimit: 20, points: [4, 2] } };

it("replaces the scoring of questions by their level, only when it is uniform", () => {
  expect(scored(voice, 1, DEFAULT_SCORING)).toEqual({ ...voice, points: 10, penalty: 0 });
  expect(scored(vote, 3, DEFAULT_SCORING)).toEqual({ ...vote, penalty: 0, choice: { ...vote.choice, points: [30, 15, 8, 4, 2, 0] } });
  expect(vote.choice!.points).toEqual([4, 2]);
  expect(scored(vote, 1, { ...DEFAULT_SCORING, uniform: false })).toBe(vote);
});

it("remembers the settings, reads the ones from before the levels and ignores damaged ones", () => {
  expect(readScoring()).toEqual(DEFAULT_SCORING);
  const mine = { uniform: false, levels: { ...DEFAULT_SCORING.levels, 2: { points: 7, orderPoints: [7, 1], penalty: 3 } } };
  saveScoring(mine);
  expect(readScoring()).toEqual(mine);
  store.set("snippet-quiz:scoring", '{"uniform":false,"points":12,"orderPoints":[6],"penalty":1}');
  expect(readScoring()).toEqual({ uniform: false, levels: { ...DEFAULT_SCORING.levels, 1: { points: 12, orderPoints: [6], penalty: 1 } } });
  for (const bad of ["{", "null", '{"points":-1}', '{"levels":{"2":{}}}', '{"levels":{"3":null}}', '{"uniform":1}']) {
    store.set("snippet-quiz:scoring", bad);
    expect(readScoring()).toEqual(DEFAULT_SCORING);
  }
});
