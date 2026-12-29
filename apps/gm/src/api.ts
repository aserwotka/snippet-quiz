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
}

export interface QuizSet { name: string; questions: Question[] }
export interface QuizSetSummary { id: string; name: string; questionCount: number; readyCount: number; readable: boolean }

export const MAX_SET_NAME = 80;
export const MAX_QUESTION_NAME = 100;
export const MAX_FRAGMENT_SECONDS = 120;
export const isReady = (q: Question) => (q.photo !== null || q.clip !== null) && q.text.trim() !== "" && q.answer.trim() !== "";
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
};
