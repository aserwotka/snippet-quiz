/** Difficulty: 1 is the easiest. */
export type Level = 1 | 2 | 3;
export const LEVELS: readonly Level[] = [1, 2, 3];
export const LEVEL_NAMES: Record<Level, string> = { 1: "Łatwy", 2: "Średni", 3: "Trudny" };
