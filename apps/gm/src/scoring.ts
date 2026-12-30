import type { Question } from "./api.ts";
import { LEVELS, type Level } from "./levels.ts";
import { MAX_POINTS, parsePoints } from "./points.ts";

export interface LevelScoring {
  /** For a question answered aloud. */
  points: number;
  /** For the first, second... correct vote; further players get the last value. */
  orderPoints: number[];
  /** For a wrong answer; 0 turns it off. */
  penalty: number;
}

/** The Game Master's scoring for all question sets, kept in the settings of the application. */
export interface Scoring {
  /** On: used in every new session instead of the scoring written in the questions. Off: only given to new questions. */
  uniform: boolean;
  levels: Record<Level, LevelScoring>;
}

export const DEFAULT_SCORING: Scoring = {
  uniform: true,
  levels: {
    1: { points: 10, orderPoints: [10, 5, 3, 2, 1, 0], penalty: 0 },
    2: { points: 20, orderPoints: [20, 10, 5, 3, 2, 0], penalty: 0 },
    3: { points: 30, orderPoints: [30, 15, 8, 4, 2, 0], penalty: 0 },
  },
};
const KEY = "snippet-quiz:scoring";

const isPoints = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_POINTS;
const isScoring = ({ points, orderPoints, penalty }: LevelScoring) => isPoints(points) && isPoints(penalty) && Array.isArray(orderPoints) && !!parsePoints(orderPoints.join(","));

export function readScoring(): Scoring {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Scoring & LevelScoring>;
    // Before the levels there was one scoring; now it belongs to the easy level.
    const { uniform = true, levels = {}, points, orderPoints, penalty } = saved;
    const old = points === undefined ? undefined : { points, orderPoints, penalty };
    const scoring = { uniform, levels: { ...DEFAULT_SCORING.levels, ...(old && { 1: old }), ...levels } } as Scoring;
    if (typeof uniform === "boolean" && LEVELS.every((level) => isScoring(scoring.levels[level]))) return scoring;
  } catch (error) { console.warn("Invalid scoring settings", error); }
  return DEFAULT_SCORING;
}

export const saveScoring = (scoring: Scoring) => localStorage.setItem(KEY, JSON.stringify(scoring));

/** The question as it will be scored in a new session. The question set is not changed. */
export function scored(question: Question, level: Level, { uniform, levels }: Scoring): Question {
  if (!uniform) return question;
  const { points, orderPoints, penalty } = levels[level];
  return question.choice ? { ...question, penalty, choice: { ...question.choice, points: orderPoints } } : { ...question, points, penalty };
}
