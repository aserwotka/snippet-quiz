import { encryptMedia, newMediaKey, randomCode, type MediaKind, type MediaRef, type Question } from "@snippet-quiz/shared";
import { mediaUrl, type Choice, type Crop } from "./api.ts";
import type { Item } from "./sessions.ts";

const MAX_STORED_SIDE = 1920;
const MAX_FRAGMENT_SIDE = 1280;

/**
 * Draws the selected part into a new image. Players receive only these pixels,
 * so the rest of the photo cannot be recovered from the question.
 */
async function render(image: ImageBitmap, crop: Crop, maxSide: number, maxScale: number): Promise<Blob> {
  const width = Math.max(1, image.width * crop.width), height = Math.max(1, image.height * crop.height);
  const scale = Math.min(maxSide / Math.max(width, height), maxScale);
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, image.width * crop.x, image.height * crop.y, width, height, 0, 0, canvas.width, canvas.height);
  return canvas.convertToBlob({ type: "image/webp", quality: 0.85 });
}

/** A smaller copy of a chosen photo with the same proportions. The original file is only read. */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const image = await createImageBitmap(file);
  try { return await render(image, { x: 0, y: 0, width: 1, height: 1 }, MAX_STORED_SIDE, 1); } finally { image.close(); }
}

type Load = () => Promise<Uint8Array<ArrayBuffer>>;

export interface Prepared {
  questions: Question[];
  /** Loads encrypted items, as sent to players. */
  media: Map<string, Load>;
  /** Addresses of plain items for the Game Master's own screen. */
  urls: Map<string, string>;
}

// The current and the next question, two items each.
const KEPT_IN_MEMORY = 4;

/** Puts the options in a random order, the same for all players. */
function shuffled(answer: string, { wrong, timeLimit, points }: Choice): NonNullable<Question["choice"]> {
  const options = [answer, ...wrong].map((text, i) => ({ text: text.trim(), correct: i === 0 }));
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [options[i], options[j]] = [options[j]!, options[i]!];
  }
  return { options: options.map((o) => o.text), correct: options.findIndex((o) => o.correct), limitSeconds: timeLimit, points };
}

/** Turns finished questions, possibly from several sets, into a game. */
export async function prepareGame(items: Item[]): Promise<Prepared> {
  const media: Prepared["media"] = new Map(), urls: Prepared["urls"] = new Map();
  const recent = new Map<string, ReturnType<Load>>();

  /** Films stay on the disk until they are needed; then all players share one encrypted copy. */
  const add = (kind: MediaKind, url: string, read: () => Promise<Blob>): MediaRef => {
    // Random ids: nothing about the content may leak before it is shown.
    const id = randomCode(12), key = newMediaKey();
    media.set(id, () => {
      const known = recent.get(id);
      if (known) return known;
      const loading = read().then(async (blob) => (await encryptMedia(blob, key)).bytes);
      loading.catch(() => recent.delete(id));
      recent.set(id, loading);
      if (recent.size > KEPT_IN_MEMORY) recent.delete(recent.keys().next().value!);
      return loading;
    });
    urls.set(id, url);
    return { id, key, kind };
  };
  const addBlob = (blob: Blob) => add("photo", URL.createObjectURL(blob), async () => blob);
  const readFrom = async (setId: string, name: string, headers?: HeadersInit) => {
    const response = await fetch(mediaUrl(setId, name), { headers });
    if (!response.ok) throw new Error(`Missing media ${name}`);
    return response.blob();
  };

  const questions: Question[] = [];
  // One at a time, so that large sets do not decode all photos at once.
  for (const { setId, setName, level, question: q } of items) {
    const read = (name: string, headers?: HeadersInit) => readFrom(setId, name, headers);
    const { type, photo, crop, clip } = q;
    const base = { text: q.text, answer: q.answer, points: q.points, penalty: q.penalty, choice: q.choice && shuffled(q.answer, q.choice), topic: { setId, set: setName, level } };
    if (clip) {
      const kind = type;
      const addClip = async (file: string) => {
        await read(file, { Range: "bytes=0-0" }); // A missing file is reported before the game, not during it.
        return add(kind, mediaUrl(setId, file), () => read(file));
      };
      const questionMedia = await addClip(clip.question.file);
      // Sent once when both are the same fragment.
      const answerMedia = clip.answer.file === clip.question.file ? questionMedia : await addClip(clip.answer.file);
      questions.push({ ...base, questionMedia, answerMedia });
      continue;
    }
    if (!photo) { questions.push({ ...base, questionMedia: null, answerMedia: null }); continue; }
    const whole = await read(photo);
    const image = await createImageBitmap(whole);
    const fragment = await render(image, crop, MAX_FRAGMENT_SIDE, 4);
    image.close();
    questions.push({ ...base, questionMedia: addBlob(fragment), answerMedia: addBlob(whole) });
  }
  return { questions, media, urls };
}
