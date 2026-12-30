import type { Level } from "@snippet-quiz/shared";
import type { Question, QuizSet } from "./api.ts";

export { LEVELS, LEVEL_NAMES, type Level } from "@snippet-quiz/shared";

export const levelOf = (question: Question, set: QuizSet): Level => question.level ?? set.level;
