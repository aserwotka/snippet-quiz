/** Access to question sets on the disk. The requests are answered by the Windows application (apps/library). */
export interface Crop { x: number; y: number; width: number; height: number }

export interface Question {
  id: string;
  type: "photo";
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
}

export interface QuizSet { name: string; questions: Question[] }
export interface QuizSetSummary { id: string; name: string; questionCount: number; readyCount: number; readable: boolean }

export const MAX_SET_NAME = 80;
export const MAX_QUESTION_NAME = 100;
export const isReady = (q: Question) => q.photo !== null && q.text.trim() !== "" && q.answer.trim() !== "";
export const mediaUrl = (setId: string, name: string) => `/api/sets/${encodeURIComponent(setId)}/media/${name}`;

async function request(method: string, path: string, body?: BodyInit, type = "application/json"): Promise<Response> {
  const response = await fetch(`/api/${path}`, { method, body, headers: body === undefined ? undefined : { "Content-Type": type } });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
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
  /** False when the user cancelled choosing a file. */
  export: async (id: string) => (await json<{ done: boolean }>("POST", `${set(id)}/export`)).done,
  import: async () => (await json<{ set: QuizSetSummary | null }>("POST", "import")).set,
};
