// tests/concurrency.test.ts
// Saves that arrive together (spec 7.2, design 6.1).

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { newAccount, type Saved } from "./helpers";

/** A database in which `meanwhile` runs between each save's read and its write. */
function interrupted(meanwhile: () => Promise<unknown>): D1Database {
  return {
    prepare: (sql: string) => env.DB.prepare(sql),
    async batch(statements: D1PreparedStatement[]) {
      const results = await env.DB.batch(statements);
      // The read of a save is its batch of four.
      if (statements.length === 4 && results.every((result) => result.meta.changes === 0)) await meanwhile();
      return results;
    },
  } as unknown as D1Database;
}

const bump = (account: string, uid: string) =>
  env.DB.prepare("UPDATE notes SET version = version + 1 WHERE account_id = ?1 AND uid = ?2").bind(account, uid).run();

describe("saves of one note at the same moment", () => {
  it("keep every text they replace", async () => {
    const user = await newAccount();
    await user.save("a", "start");
    const texts = ["from one", "from two", "from three", "from four", "from five"];
    const replies = await Promise.all(texts.map((text) => user.put("a", text, 1)));

    const stored: string[] = [];
    for (const [i, reply] of replies.entries()) {
      // A save that lost 3 times is a 503: its client keeps the text and tries again.
      expect([200, 503]).toContain(reply.status);
      if (reply.status === 200) stored.push(texts[i]!);
    }
    expect(stored.length).toBeGreaterThan(1);

    const kept = [...(await user.backups("a")).map((row) => row.text), await user.content("a")];
    expect(kept.sort()).toEqual(["start", ...stored].sort());
  });

  it("read again when the note changed under them", async () => {
    const user = await newAccount();
    await user.save("a", "start");
    let others = 0;
    const DB = interrupted(async () => {
      if (others++ === 0) await bump(user.id, "a");
    });
    const reply = await user.put("a", "mine", 1, {}, { env: { DB } });
    expect(await reply.json<Saved>()).toMatchObject({ version: 3, conflict: true });
    expect(others).toBe(2);
    expect((await user.backups("a")).map((row) => row.text)).toEqual(["start"]);
  });

  it("give up with a 503 after 3 tries, changing nothing", async () => {
    const user = await newAccount();
    await user.save("a", "start");
    let others = 0;
    const DB = interrupted(async () => {
      others++;
      await bump(user.id, "a");
    });
    const reply = await user.put("a", "mine", 1, {}, { env: { DB } });
    expect(reply.status).toBe(503);
    expect(others).toBe(3);
    expect(await user.content("a")).toBe("start");
    expect(await user.backups("a")).toEqual([]);
  });
});

describe("creates at the same moment", () => {
  it("never go over the note limit", async () => {
    const user = await newAccount();
    const replies = await Promise.all(Array.from({ length: 20 }, (_, i) => user.put(`n${i}`, "text")));
    expect(replies.filter((reply) => reply.status === 200)).toHaveLength(6);
    expect(replies.filter((reply) => reply.status === 409)).toHaveLength(14);
    expect(await user.count()).toBe(7);
  });

  it("never go over the limit of all notes", async () => {
    const user = await newAccount();
    for (let i = 0; i < 18; i++) {
      await user.save(`old${i}`, "text");
      await user.remove(`old${i}`);
    }
    await Promise.all(Array.from({ length: 10 }, (_, i) => user.put(`n${i}`, "text")));
    expect(await user.count()).toBe(21);
  });

  it("of one uid end as one note, the other text kept", async () => {
    const user = await newAccount();
    const replies = await Promise.all([user.put("a", "from one"), user.put("a", "from two")]);
    expect(replies.map((reply) => reply.status)).toEqual([200, 200]);
    const kept = [...(await user.backups("a")).map((row) => row.text), await user.content("a")];
    expect(kept.sort()).toEqual(["from one", "from two"]);
  });
});
