// scripts/note-decrypt.ts
// Reads what src/db/crypto.ts wrote (design 8.5), for check-export.mjs. Apart from the script so that
// a test can prove the two agree. It only decrypts: nothing here can write a note.

const IV_BYTES = 12;
const KEY_NAME = /^NOTE_KEY_([1-9]\d?)$/;

export type Field = "text" | "title";

export interface NoteKeys {
  /** The key of each number, taken from NOTE_KEY_1, NOTE_KEY_2, … */
  byNumber: Map<number, CryptoKey>;
}

/** Base64 or base64url to bytes. */
function bytesOf(text: string): Uint8Array<ArrayBuffer> {
  const plain = text.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(plain.padEnd(Math.ceil(plain.length / 4) * 4, "="));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** The keys among these variables, by number. A variable that is not a 32-byte key is an error. */
export async function keysFrom(env: Record<string, string | undefined>): Promise<NoteKeys> {
  const byNumber = new Map<number, CryptoKey>();
  for (const [name, value] of Object.entries(env)) {
    const match = KEY_NAME.exec(name);
    if (!match || !value) continue;
    const bytes = bytesOf(value);
    if (bytes.length !== 32) throw new Error(`${name} must be 32 bytes`);
    byNumber.set(Number(match[1]), await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["decrypt"]));
  }
  return { byNumber };
}

/** The text of one stored value. Throws on a missing key, damaged data, or a value of another account, note or field. */
export async function decryptStored(
  keys: NoteKeys,
  account: string,
  uid: string,
  field: Field,
  stored: string,
): Promise<string> {
  if (stored === "") return "";
  const bytes = bytesOf(stored);
  const number = bytes[0] ?? 0;
  const key = keys.byNumber.get(number);
  if (!key) throw new Error(`NOTE_KEY_${number} is not set`);
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: bytes.subarray(1, 1 + IV_BYTES),
      additionalData: new TextEncoder().encode(JSON.stringify([account, uid, field])),
    },
    key,
    bytes.subarray(1 + IV_BYTES),
  );
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(plain);
}
