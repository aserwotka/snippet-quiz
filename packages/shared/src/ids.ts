// No 0/O, 1/I/L: codes are read aloud and typed by hand.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function randomCode(length: number): string {
  let out = "";
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      // Rejection sampling keeps the distribution uniform.
      if (byte < 256 - (256 % ALPHABET.length) && out.length < length) out += ALPHABET[byte % ALPHABET.length];
    }
  }
  return out;
}

export const normalizeCode = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const ROOM_CODE_LENGTH = 5;
export const PLAYER_KEY_LENGTH = 6;
