export const MAX_POINTS = 1000;
const MAX_PLACES = 8;

/** Accepts for example "4, 2, 1, 0" or "4-2-1-0". Null when it is not a list of points. */
export function parsePoints(text: string): number[] | null {
  const parts = text.split(/[\s,;-]+/).filter(Boolean);
  if (parts.length < 1 || parts.length > MAX_PLACES || !parts.every((p) => /^\d{1,4}$/.test(p) && Number(p) <= MAX_POINTS)) return null;
  return parts.map(Number);
}
