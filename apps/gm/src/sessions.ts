import { ApiError, api, isReady, type Question, type QuizSet, type SavedSession, type SessionQuestion } from "./api.ts";
import { levelOf, type Level } from "./levels.ts";

/** A question of a session, with the scoring of this session. */
export interface Item { setId: string; question: Question; level: Level }

/** Everything needed to open a session, new or continued. */
export interface SessionPlan { id: string; name: string; items: Item[]; previous: SavedSession | null }

/** Splits the questions equally. What one set cannot give is taken from the others. */
export function distribute(total: number, available: number[]): number[] {
  const counts = available.map(() => 0);
  let left = Math.min(total, available.reduce((a, b) => a + b, 0));
  while (left > 0) {
    const open = available.flatMap((max, i) => (counts[i]! < max ? [i] : []));
    const share = Math.max(1, Math.floor(left / open.length));
    for (const i of open) {
      const added = Math.min(share, available[i]! - counts[i]!, left);
      counts[i]! += added;
      left -= added;
    }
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
export function draw(sets: { id: string; set: QuizSet; count: number }[], random: boolean): Item[] {
  const chosen = sets.flatMap(({ id, set, count }) => {
    const ready = set.questions.filter(isReady);
    return (random ? shuffle(ready) : ready).slice(0, count).map((question) => ({ setId: id, question, level: levelOf(question, set) }));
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
    return set && question && isReady(question) ? [{ setId: entry.set, question: withScoring(question, entry), level: levelOf(question, set) }] : [];
  });
  return { plan: { id, name: previous.name, items, previous }, missing: rest.length - items.length };
}
