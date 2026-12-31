import { ApiError, api, isReady, type Question, type QuizSet, type SavedSession, type SessionQuestion } from "./api.ts";
import { levelOf, type Level } from "./levels.ts";

/** A question of a session, with the scoring of this session. */
export interface Item { setId: string; setName: string; question: Question; level: Level }

/** Everything needed to open a session, new or continued. */
export interface SessionPlan { id: string; name: string; items: Item[]; previous: SavedSession | null; tournament: boolean }

/** Splits the questions between sets by their proportions. What one set cannot give is split again between the others. */
export function distribute(total: number, sets: { available: number; weight: number }[]): number[] {
  const counts = sets.map(() => 0);
  let left = Math.min(total, sets.reduce((sum, s) => sum + s.available, 0));
  let open = sets.map((s, i) => ({ ...s, i }));
  while (left > 0) {
    const weights = open.reduce((sum, s) => sum + s.weight, 0);
    const shares = open.map((s) => ({ ...s, share: (left * s.weight) / weights }));
    const full = shares.filter((s) => s.share >= s.available);
    if (full.length === 0) {
      for (const s of shares) counts[s.i] = Math.floor(s.share);
      left -= shares.reduce((sum, s) => sum + Math.floor(s.share), 0);
      // The remaining few go where rounding down took the most.
      const byLoss = [...shares].sort((a, b) => (b.share % 1) - (a.share % 1));
      for (const s of byLoss.slice(0, left)) counts[s.i]!++;
      break;
    }
    for (const s of full) { counts[s.i] = s.available; left -= s.available; }
    open = open.filter((s) => !full.some((f) => f.i === s.i));
  }
  return counts;
}

function shuffle<T>(values: readonly T[]): T[] {
  const all = [...values];
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [all[i], all[j]] = [all[j]!, all[i]!];
  }
  return all;
}

/** Chooses questions without repeating any. In the order of the sets these are the first questions of each. */
export function draw(sets: { id: string; set: QuizSet; count: number; levels: ReadonlySet<Level> }[], random: boolean): Item[] {
  const chosen = sets.flatMap(({ id, set, count, levels }) => {
    const ready = set.questions.filter((q) => isReady(q) && levels.has(levelOf(q, set)));
    return (random ? shuffle(ready) : ready).slice(0, count).map((question) => ({ setId: id, setName: set.name, question, level: levelOf(question, set) }));
  });
  return random ? shuffle(chosen) : chosen;
}

export const toEntry = ({ setId, question: q }: Item): SessionQuestion => ({ set: setId, id: q.id, points: q.points, penalty: q.penalty, orderPoints: q.choice?.points ?? null });

function withScoring(q: Question, { points, penalty, orderPoints }: SessionQuestion): Question {
  // The kind of the question was changed since the session was saved: its own scoring is the only sensible one.
  if (!q.choice !== !orderPoints) return q;
  return { ...q, points, penalty, choice: q.choice && { ...q.choice, points: orderPoints! } };
}

/** Finds the questions still to be played. `missing` counts those removed or unfinished since the session was saved. */
export async function loadSession(id: string): Promise<{ plan: SessionPlan; missing: number }> {
  const previous = await api.openSession(id);
  const rest = previous.questions.slice(previous.completed);
  const sets = new Map<string, QuizSet | null>();
  for (const setId of new Set(rest.map((q) => q.set))) {
    sets.set(setId, await api.open(setId).catch((error) => {
      if (error instanceof ApiError && (error.status === 404 || error.status === 400)) return null;
      throw error;
    }));
  }
  const items = rest.flatMap((entry) => {
    const set = sets.get(entry.set), question = set?.questions.find((q) => q.id === entry.id);
    return set && question && isReady(question) ? [{ setId: entry.set, setName: set.name, question: withScoring(question, entry), level: levelOf(question, set) }] : [];
  });
  return { plan: { id, name: previous.name, items, previous, tournament: previous.tournament }, missing: rest.length - items.length };
}
