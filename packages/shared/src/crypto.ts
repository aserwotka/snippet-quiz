const ALGORITHM = "AES-GCM";
const IV_BYTES = 12;

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const newMediaKey = () => toBase64(crypto.getRandomValues(new Uint8Array(32)));

/** Encrypts one media item with its own key. Layout: IV, then ciphertext of [type length][MIME type][data]. */
export async function encryptMedia(data: Blob, key = newMediaKey()): Promise<{ key: string; bytes: Uint8Array<ArrayBuffer> }> {
  const type = new TextEncoder().encode(data.type.slice(0, 255));
  const plain = new Uint8Array(1 + type.length + data.size);
  plain[0] = type.length;
  plain.set(type, 1);
  plain.set(new Uint8Array(await data.arrayBuffer()), 1 + type.length);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const cryptoKey = await crypto.subtle.importKey("raw", fromBase64(key), ALGORITHM, false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: ALGORITHM, iv }, cryptoKey, plain));
  const bytes = new Uint8Array(IV_BYTES + cipher.length);
  bytes.set(iv);
  bytes.set(cipher, IV_BYTES);
  return { key, bytes };
}

export async function decryptMedia(bytes: Uint8Array<ArrayBuffer>, key: string): Promise<Blob> {
  const cryptoKey = await crypto.subtle.importKey("raw", fromBase64(key), ALGORITHM, false, ["decrypt"]);
  const iv = bytes.subarray(0, IV_BYTES);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: ALGORITHM, iv }, cryptoKey, bytes.subarray(IV_BYTES)));
  const typeLength = plain[0]!;
  return new Blob([plain.subarray(1 + typeLength)], { type: new TextDecoder().decode(plain.subarray(1, 1 + typeLength)) });
}
