import type { Question } from "./api.ts";
import { MAX_POINTS, parsePoints } from "./points.ts";

/** The Game Master's scoring for all question sets, kept in the settings of the application. */
export interface Scoring {
  /** On: used in every new session instead of the scoring written in the questions. Off: only given to new questions. */
  uniform: boolean;
  /** For a question answered aloud. */
  points: number;
  /** For the first, second... correct vote; further players get the last value. */
  orderPoints: number[];
  /** For a wrong answer; 0 turns it off. */
  penalty: number;
}

export const DEFAULT_SCORING: Scoring = { uniform: true, points: 10, orderPoints: [10, 5, 3, 2, 1, 0], penalty: 0 };
const KEY = "snippet-quiz:scoring";

const isPoints = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_POINTS;

export function readScoring(): Scoring {
  try {
    const saved = { ...DEFAULT_SCORING, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Scoring>) };
    if (typeof saved.uniform === "boolean" && isPoints(saved.points) && isPoints(saved.penalty) && Array.isArray(saved.orderPoints) && parsePoints(saved.orderPoints.join(","))) return saved;
  } catch (error) { console.warn("Invalid scoring settings", error); }
  return DEFAULT_SCORING;
}

export const saveScoring = (scoring: Scoring) => localStorage.setItem(KEY, JSON.stringify(scoring));

/** The question as it will be scored in a new session. The question set is not changed. */
export function scored(question: Question, { uniform, points, orderPoints, penalty }: Scoring): Question {
  if (!uniform) return question;
  return question.choice ? { ...question, penalty, choice: { ...question.choice, points: orderPoints } } : { ...question, points, penalty };
}
