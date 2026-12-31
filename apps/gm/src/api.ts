import type { Progress, Settings } from "@snippet-quiz/shared";
import type { Level } from "./levels.ts";

/** Access to question sets on the disk. The requests are answered by the Windows application (apps/library). */
export interface Crop { x: number; y: number; width: number; height: number }

/** A piece cut out of a film or a recording. Times are seconds in the original file. */
export interface Fragment { file: string; start: number; end: number }

export interface Clip {
  question: Fragment;
  answer: Fragment;
  /** The original file on this computer; unknown in sets received from others. */
  source: string | null;
}

/** Rules of a multiple choice question; the correct option is the question's answer. */
export interface Choice {
  wrong: string[];
  /** Seconds; 0 means no limit. */
  timeLimit: number;
  /** For the first, second... correct answer; further players get the last value. */
  points: number[];
}

/** An original file opened for choosing fragments. */
export interface MediaSource { id: string; path: string; name: string; kind: "video" | "audio"; duration: number; playable: boolean }

export interface Question {
  id: string;
  type: "photo" | "video" | "audio";
  /** Optional label for the Game Master; never shown to players. */
  name: string;
  text: string;
  answer: string;
  points: number;
  penalty: number;
  /** File name in the set's media folder. */
  photo: string | null;
  /** Fractions of the photo's size, so the selection does not depend on the resolution. */
  crop: Crop;
  clip: Clip | null;
  /** Null in questions answered aloud. A multiple choice question may have no media. */
  choice: Choice | null;
  /** Null: the same as the set. */
  level: Level | null;
}

export interface QuizSet { name: string; questions: Question[]; level: Level }
export interface QuizSetSummary { id: string; name: string; questionCount: number; readyCount: number; readable: boolean;
  /** Complete questions on each level, from the easiest. */
  readyByLevel: number[] }

/** Scoring of one question in a session. `orderPoints` belongs to multiple choice. */
export interface SessionQuestion { set: string; id: string; points: number; penalty: number; orderPoints: number[] | null }

/** A session as kept on the disk. The first `completed` questions have been played. */
export interface SavedSession extends Progress { name: string; code: string; secret: string; settings: Omit<Settings, "tournament">; questions: SessionQuestion[]; tournament: boolean }

export interface SessionSummary {
  id: string; name: string; savedAt: string; completed: number; total: number; readable: boolean;
  players: { nick: string; avatar: string; score: number }[];
}

export const MAX_SET_NAME = 80;
export const MAX_QUESTION_NAME = 100;
export const MAX_FRAGMENT_SECONDS = 120;
/** What is missing for a question to be used in a game, in words for the Game Master. The library checks the same. */
export function missingParts(q: Question): string[] {
  const missing: string[] = [];
  if (!q.choice && !q.photo && !q.clip) missing.push("zdjęcie, film lub dźwięk");
  if (!q.text.trim()) missing.push("treść pytania");
  if (!q.choice) { if (!q.answer.trim()) missing.push("odpowiedź"); return missing; }
  const options = [q.answer, ...q.choice.wrong].map((o) => o.trim().toLocaleLowerCase());
  if (options.some((o) => !o)) missing.push("wszystkie odpowiedzi");
  else if (new Set(options).size < options.length) missing.push("różne odpowiedzi (dwie są takie same)");
  return missing;
}
export const isReady = (q: Question) => missingParts(q).length === 0;
export const mediaUrl = (setId: string, name: string) => `/api/sets/${encodeURIComponent(setId)}/media/${name}`;

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function request(method: string, path: string, body?: BodyInit, type = "application/json"): Promise<Response> {
  const response = await fetch(`/api/${path}`, { method, body, headers: body === undefined ? undefined : { "Content-Type": type } });
  if (!response.ok) throw new ApiError(response.status, `${method} ${path}: ${response.status} ${await response.text()}`);
  return response;
}
const json = async <T>(...args: Parameters<typeof request>): Promise<T> => (await request(...args)).json();
const set = (id: string) => `sets/${encodeURIComponent(id)}`;

export const api = {
  list: () => json<QuizSetSummary[]>("GET", "sets"),
  create: (name: string) => json<QuizSetSummary>("POST", "sets", JSON.stringify({ name })),
  open: (id: string) => json<QuizSet>("GET", set(id)),
  save: (id: string, content: QuizSet) => request("PUT", set(id), JSON.stringify(content)),
  remove: (id: string) => request("DELETE", set(id)),
  // An ArrayBuffer, because WebView2 does not pass Blob bodies to the application.
  addPhoto: async (id: string, photo: Blob) => (await json<{ name: string }>("POST", `${set(id)}/media`, await photo.arrayBuffer(), photo.type)).name,
  /** Lets the user choose a film or a recording. Null when cancelled. */
  chooseSource: async () => (await json<{ source: MediaSource | null }>("POST", "source")).source,
  openSource: async (path: string) => (await json<{ source: MediaSource }>("POST", "source/open", JSON.stringify({ path }))).source,
  closeSource: (id: string) => request("DELETE", `source/${id}`),
  /** Makes a temporary copy playable in a browser. */
  convertSource: (id: string) => request("POST", `source/${id}/convert`),
  progress: async (id: string) => (await json<{ progress: number }>("GET", `source/${id}/progress`)).progress,
  cut: async (id: string, source: string, start: number, end: number) =>
    (await json<{ name: string }>("POST", `${set(id)}/clips`, JSON.stringify({ source, start, end }))).name,
  /** False when the user cancelled choosing a file. */
  export: async (id: string) => (await json<{ done: boolean }>("POST", `${set(id)}/export`)).done,
  import: async () => (await json<{ set: QuizSetSummary | null }>("POST", "import")).set,
  listSessions: () => json<SessionSummary[]>("GET", "sessions"),
  openSession: (id: string) => json<SavedSession>("GET", `sessions/${id}`),
  saveSession: (id: string, content: SavedSession) => request("PUT", `sessions/${id}`, JSON.stringify(content)),
  removeSession: (id: string) => request("DELETE", `sessions/${id}`),
};
