// src/db/crypto.ts
// Encryption of note text and titles (design 8.5): AES-256-GCM, stored as base64 of the key number,
// the IV and the ciphertext with its tag. The secrets are NOTE_KEY_1, NOTE_KEY_2, …: the highest
// number writes, and each value says which one reads it.

import type { AccountId } from "../auth/account-id";

export type Field = "text" | "title";

export interface NoteCipher {
  /** The stored form of a text. Empty text stays "". */
  encrypt(account: AccountId, uid: string, field: Field, text: string): Promise<string>;
  /** Throws on a missing or wrong key, damaged data, or bytes of another account, note or field. */
  decrypt(account: AccountId, uid: string, field: Field, stored: string): Promise<string>;
  /** The number of the key that writes: the highest NOTE_KEY_n that is set. */
  newestKey(): number;
}

const IV_BYTES = 12;
const KEY_NAME = /^NOTE_KEY_([1-9]\d?)$/;

// Imported keys, by secret. They are the server's, not an account's, so they may stay between requests.
const imported = new Map<string, Promise<CryptoKey>>();

/** The AES key of one secret. */
function importKey(secret: string): Promise<CryptoKey> {
  let key = imported.get(secret);
  if (!key) {
    const bytes = Uint8Array.fromBase64(secret, { alphabet: "base64url" });
    if (bytes.length !== 32) throw new Error("a note key must be 32 bytes");
    key = crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
    imported.set(secret, key);
  }
  return key;
}

/** What ties a value to its owner. */
function boundTo(account: AccountId, uid: string, field: Field): Uint8Array {
  return new TextEncoder().encode(JSON.stringify([account, uid, field]));
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * The first two characters of every stored value that key `number` wrote. The first byte is the key
 * number; two base64 characters carry it and 4 bits of the random IV, so there are 16 of them.
 * SQL cannot decode base64, but it can tell by these two characters which key a row is under.
 */
export function prefixesOf(number: number): string[] {
  const first = BASE64[number >> 2]!;
  return Array.from({ length: 16 }, (_, iv) => first + BASE64[((number & 3) << 4) | iv]!);
}

/** The cipher over the note keys among the Worker's secrets. */
export function noteCipher(env: object): NoteCipher {
  const secrets = env as Record<string, unknown>;

  /** The key with this number. */
  function keyNumbered(number: number): Promise<CryptoKey> {
    const secret = secrets[`NOTE_KEY_${number}`];
    if (typeof secret !== "string" || secret === "") throw new Error(`NOTE_KEY_${number} is not set`);
    return importKey(secret);
  }

  /** The highest key number that is set. */
  function newestNumber(): number {
    const numbers = Object.keys(secrets).flatMap((name) => {
      const match = KEY_NAME.exec(name);
      return match ? [Number(match[1])] : [];
    });
    if (numbers.length === 0) throw new Error("no note key is set");
    return Math.max(...numbers);
  }

  return {
    newestKey: newestNumber,

    async encrypt(account, uid, field, text) {
      if (text === "") return "";
      const number = newestNumber();
      const key = await keyNumbered(number);
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const sealed = new Uint8Array(
        await crypto.subtle.encrypt(
          { name: "AES-GCM", iv, additionalData: boundTo(account, uid, field) },
          key,
          new TextEncoder().encode(text),
        ),
      );
      const out = new Uint8Array(1 + IV_BYTES + sealed.length);
      out[0] = number;
      out.set(iv, 1);
      out.set(sealed, 1 + IV_BYTES);
      return out.toBase64();
    },

    async decrypt(account, uid, field, stored) {
      if (stored === "") return "";
      const bytes = Uint8Array.fromBase64(stored);
      const key = await keyNumbered(bytes[0] ?? 0);
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes.subarray(1, 1 + IV_BYTES), additionalData: boundTo(account, uid, field) },
        key,
        bytes.subarray(1 + IV_BYTES),
      );
      // ignoreBOM: a text that starts with U+FEFF keeps it.
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(plain);
    },
  };
}
