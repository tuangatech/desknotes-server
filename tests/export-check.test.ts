// tests/export-check.test.ts
// scripts/check-export.mjs reads what the server wrote (design 12.5): its decryption agrees with src/db/crypto.ts.

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { decryptStored, keysFrom } from "../scripts/note-decrypt";
import { newAccount } from "./helpers";

const variables = env as unknown as Record<string, string | undefined>;

interface Row {
  content: string;
  title: string;
}

describe("the check of a weekly copy", () => {
  it("opens the text and the title of a note and of its backup with the note key", async () => {
    const user = await newAccount();
    await user.save("a", "Plum jam\nfirst");
    await user.save("a", "Plum jam\nsecond", 1);
    const keys = await keysFrom(variables);
    expect(keys.byNumber.has(1)).toBe(true);

    const note = (await env.DB.prepare("SELECT content, title FROM notes WHERE account_id = ?1 AND uid = 'a'")
      .bind(user.id)
      .first<Row>())!;
    const backup = (await env.DB.prepare("SELECT content, title FROM backups WHERE account_id = ?1 AND note_uid = 'a'")
      .bind(user.id)
      .first<Row>())!;

    expect(await decryptStored(keys, user.id, "a", "text", note.content)).toBe("Plum jam\nsecond");
    expect(await decryptStored(keys, user.id, "a", "title", note.title)).toBe("Plum jam");
    expect(await decryptStored(keys, user.id, "a", "text", backup.content)).toBe("Plum jam\nfirst");
  });

  it("fails for another account, another note, another field and a key that is not there", async () => {
    const user = await newAccount();
    const other = await newAccount();
    await user.save("a", "Plum jam");
    const { content } = (await env.DB.prepare("SELECT content FROM notes WHERE account_id = ?1 AND uid = 'a'")
      .bind(user.id)
      .first<Row>())!;
    const keys = await keysFrom(variables);

    await expect(decryptStored(keys, other.id, "a", "text", content)).rejects.toThrow();
    await expect(decryptStored(keys, user.id, "b", "text", content)).rejects.toThrow();
    await expect(decryptStored(keys, user.id, "a", "title", content)).rejects.toThrow();
    await expect(decryptStored({ byNumber: new Map() }, user.id, "a", "text", content)).rejects.toThrow(
      "NOTE_KEY_1 is not set",
    );
  });

  it("leaves an empty value empty and refuses a key of the wrong length", async () => {
    const keys = await keysFrom(variables);
    expect(await decryptStored(keys, "x", "a", "text", "")).toBe("");
    await expect(keysFrom({ NOTE_KEY_1: "c2hvcnQ" })).rejects.toThrow("NOTE_KEY_1 must be 32 bytes");
  });
});
