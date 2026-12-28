import { encryptMedia, randomCode, type VoiceQuestion } from "@snippet-quiz/shared";

/** Fractions of the image size, so a selection does not depend on the resolution. */
export interface Crop { x: number; y: number; width: number; height: number }

interface PhotoQuestion { src: string; crop: Crop; text: string; answer: string; points: number; penalty: number }

// Placeholder content until the quiz editor exists.
const SAMPLES: PhotoQuestion[] = [
  { src: "samples/lighthouse.svg", crop: { x: 0.44, y: 0.4, width: 0.13, height: 0.16 }, text: "Co to za budowla?", answer: "Latarnia morska", points: 3, penalty: 0 },
  { src: "samples/balloon.svg", crop: { x: 0.44, y: 0.7, width: 0.12, height: 0.18 }, text: "Czym można tak podróżować?", answer: "Balon na ogrzane powietrze", points: 2, penalty: 1 },
  { src: "samples/saturn.svg", crop: { x: 0.14, y: 0.5, width: 0.2, height: 0.22 }, text: "Fragment czego widać na obrazku?", answer: "Saturn i jego pierścienie", points: 4, penalty: 2 },
];

const MAX_SIDE = 1280;

/**
 * Draws the selected part into a new image. Players receive only these pixels,
 * so the rest of the photo cannot be recovered from the question.
 */
async function render(image: HTMLImageElement, crop: Crop): Promise<Blob> {
  const width = image.naturalWidth * crop.width, height = image.naturalHeight * crop.height;
  const scale = Math.min(MAX_SIDE / Math.max(width, height), 4);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d")!.drawImage(image, image.naturalWidth * crop.x, image.naturalHeight * crop.y, width, height, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not encode the image"))), "image/webp", 0.85));
}

export interface Prepared {
  questions: VoiceQuestion[];
  /** Encrypted items, as sent to players. */
  media: Map<string, Uint8Array<ArrayBuffer>>;
  /** Plain items for the Game Master's own screen. */
  urls: Map<string, string>;
}

export async function prepareSamples(): Promise<Prepared> {
  const media: Prepared["media"] = new Map(), urls: Prepared["urls"] = new Map();
  const add = async (blob: Blob) => {
    // Random ids: a name such as "lighthouse" would give the answer away.
    const id = randomCode(12);
    const { key, bytes } = await encryptMedia(blob);
    media.set(id, bytes);
    urls.set(id, URL.createObjectURL(blob));
    return { id, key };
  };
  const questions = await Promise.all(SAMPLES.map(async ({ src, crop, text, answer, points, penalty }) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const questionMedia = await add(await render(image, crop));
    const answerMedia = await add(await render(image, { x: 0, y: 0, width: 1, height: 1 }));
    return { text, answer, points, penalty, questionMedia, answerMedia };
  }));
  return { questions, media, urls };
}
