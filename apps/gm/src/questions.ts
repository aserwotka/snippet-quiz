import { encryptMedia, randomCode, type VoiceQuestion } from "@snippet-quiz/shared";
import { isReady, mediaUrl, type Crop, type QuizSet } from "./api.ts";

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

export interface Prepared {
  questions: VoiceQuestion[];
  /** Encrypted items, as sent to players. */
  media: Map<string, Uint8Array<ArrayBuffer>>;
  /** Plain items for the Game Master's own screen. */
  urls: Map<string, string>;
}

/** Turns the finished questions of a set into a game. */
export async function prepareGame(setId: string, set: QuizSet): Promise<Prepared> {
  const media: Prepared["media"] = new Map(), urls: Prepared["urls"] = new Map();
  const add = async (blob: Blob) => {
    // Random ids: nothing about the content may leak before it is shown.
    const id = randomCode(12);
    const { key, bytes } = await encryptMedia(blob);
    media.set(id, bytes);
    urls.set(id, URL.createObjectURL(blob));
    return { id, key };
  };
  const questions: VoiceQuestion[] = [];
  // One at a time, so that large sets do not decode all photos at once.
  for (const { text, answer, points, penalty, photo, crop } of set.questions.filter(isReady)) {
    const response = await fetch(mediaUrl(setId, photo!));
    if (!response.ok) throw new Error(`Missing photo ${photo}`);
    const whole = await response.blob();
    const image = await createImageBitmap(whole);
    const fragment = await render(image, crop, MAX_FRAGMENT_SIDE, 4);
    image.close();
    questions.push({ text, answer, points, penalty, questionMedia: await add(fragment), answerMedia: await add(whole) });
  }
  return { questions, media, urls };
}
