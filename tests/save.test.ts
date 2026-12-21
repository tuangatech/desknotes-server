// tests/save.test.ts
// The calls of spec section 6: reading, saving, colour and delete.

import { describe, expect, it } from "vitest";
import { newAccount, type Listed, type Read, type Saved } from "./helpers";

const error = async (reply: Response) => [reply.status, (await reply.json<{ error: string }>()).error];

describe("creating and reading", () => {
  it("creates a note at version 1, and reads it back", async () => {
    const user = await newAccount();
    const created = await user.put("shopping", "Milk\r\neggs\r", 0, { device: "mac" });
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({
      version: 1,
      updated_at: expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/),
      conflict: false,
      backup_id: null,
    });

    const reply = await user.read("shopping");
    expect(reply.headers.get("ETag")).toBe('"1"');
    expect(reply.headers.get("Cache-Control")).toBe("no-store");
    expect(reply.headers.get("X-Poll-Seconds")).toBe("30");
    expect(await reply.json()).toEqual({
      content: "Milk\neggs\n",
      version: 1,
      updated_at: expect.any(String),
      device: "mac",
      kind: "note",
    });
  });

  it("answers 304 to the version a client has, weak or in a list", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    for (const tag of ['"1"', 'W/"1"', '"7", W/"1"']) {
      const reply = await user.read("a", { headers: { "If-None-Match": tag } });
      expect(reply.status).toBe(304);
      expect(reply.headers.get("ETag")).toBe('"1"');
      expect(reply.headers.get("X-Poll-Seconds")).toBe("30");
      expect(await reply.text()).toBe("");
    }
    expect((await user.read("a", { headers: { "If-None-Match": '"2"' } })).status).toBe(200);
  });

  it("does nothing when the same text is sent again", async () => {
    const user = await newAccount();
    const first = await user.save("a", "same text");
    for (const base of [0, 1, 99]) {
      expect(await user.save("a", "same text", base)).toEqual(first);
    }
    expect(await user.backups("a")).toEqual([]);
  });

  it("stores nothing for blank text under a new uid", async () => {
    const user = await newAccount();
    expect(await user.save("a", " \n ")).toEqual({ version: 0, updated_at: null, conflict: false, backup_id: null });
    expect(await error(await user.put("a", "", 3))).toEqual([404, "no such note"]);
    expect(await user.count("uid = 'a'")).toBe(0);
  });

  it("reads and saves the main note", async () => {
    const user = await newAccount();
    expect(await user.content("main")).toBe("");
    expect(await user.save("main", "first", 1)).toMatchObject({ version: 2, conflict: false, backup_id: null });
  });

  it("says 404 'no such note' for an unknown uid", async () => {
    const user = await newAccount();
    expect(await error(await user.read("nothing"))).toEqual([404, "no such note"]);
  });

  it("keeps a leading byte order mark and other characters", async () => {
    const user = await newAccount();
    const text = "\uFEFFTiếng Việt 😀 \u0000 <b>&</b> '; DROP TABLE notes;--";
    await user.save("a", text);
    expect(await user.content("a")).toBe(text);
  });
});

describe("the list", () => {
  it("has every note that is not deleted, newest change first, with titles", async () => {
    const user = await newAccount();
    await user.save("a", "\n  Groceries   list\nmilk");
    await user.save("b", "Focus today", 0);
    const listed = await (await user.list()).json<Listed>();
    expect(listed.account).toBe(user.id);
    expect(listed.client).toEqual({
      max_notes: 7,
      max_note_chars: 20_000,
      latest_app: null,
      min_app: null,
      notice: "",
    });
    expect(listed.notes.map((note) => note.uid).sort()).toEqual(["a", "b", "main"]);
    expect(listed.notes.find((note) => note.uid === "a")).toEqual({
      uid: "a",
      title: "Groceries list",
      version: 1,
      updated_at: expect.any(String),
      device: null,
      color: null,
      kind: "note",
    });
    expect(listed.notes.find((note) => note.uid === "main")!.title).toBe("");

    await user.save("a", "Renamed", 1);
    expect((await user.notes()).find((note) => note.uid === "a")!.title).toBe("Renamed");
  });

  it("answers 304 until something of the reply changes", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    const tag = (await user.list()).headers.get("ETag")!;
    const unchanged = await user.list({ headers: { "If-None-Match": `W/${tag}` } });
    expect(unchanged.status).toBe(304);
    expect(unchanged.headers.get("X-Poll-Seconds")).toBe("30");

    await user.paint("a", "blue");
    const changed = await user.list({ headers: { "If-None-Match": tag } });
    expect(changed.status).toBe(200);
    expect(changed.headers.get("ETag")).not.toBe(tag);
  });
});

describe("saving over another version", () => {
  it("keeps the replaced text and reports the clash", async () => {
    const user = await newAccount();
    await user.save("a", "from the laptop");
    const second = await user.save("a", "from the phone", 0);
    expect(second).toMatchObject({ version: 2, conflict: true, backup_id: expect.any(Number) });
    expect(await user.content("a")).toBe("from the phone");

    const [backup] = await user.backups("a");
    expect(backup).toMatchObject({ id: second.backup_id!, text: "from the laptop", version: 1, chars: 15 });
  });

  it("reports no conflict for a backup that is not a clash", async () => {
    const user = await newAccount();
    await user.save("a", "a long enough line of text");
    expect(await user.save("a", "a", 1)).toMatchObject({ conflict: false, backup_id: null });
    expect((await user.backups("a")).map((backup) => backup.text)).toEqual(["a long enough line of text"]);
  });

  it("keeps the text that is wiped", async () => {
    const user = await newAccount();
    await user.save("a", "precious");
    await user.save("a", "", 1);
    expect(await user.content("a")).toBe("");
    expect((await user.backups("a")).map((backup) => backup.text)).toEqual(["precious"]);
  });
});

describe("kind and device", () => {
  it("sets the kind when the note is made, and never again", async () => {
    const user = await newAccount();
    await user.put("f", "- [ ] one", 0, { kind: "focus" });
    await user.put("f", "- [ ] two", 1, { kind: "note" });
    expect((await (await user.read("f")).json<Read>()).kind).toBe("focus");
    await user.put("main", "text", 1, { kind: "focus" });
    expect((await (await user.read("main")).json<Read>()).kind).toBe("note");
  });

  it("takes a Reminder as a kind of its own, with the same rules", async () => {
    const user = await newAccount();
    await user.put("r", "[3pm] Call Sam", 0, { kind: "reminder" });
    await user.put("r", "[3pm] Call Sam\n[Tue Thu 3pm] Standup", 1, { kind: "note" });
    expect((await (await user.read("r")).json<Read>()).kind).toBe("reminder");
    await user.put("main", "text", 1, { kind: "reminder" });
    expect((await (await user.read("main")).json<Read>()).kind).toBe("note");
    const list = await (await user.list()).json<{ notes: { uid: string; kind: string }[] }>();
    expect(list.notes.find((note) => note.uid === "r")?.kind).toBe("reminder");
  });

  it("reduces the device to what it may hold", async () => {
    const user = await newAccount();
    await user.put("a", "text", 0, { device: "<b>Tuan's_Mac-2.local</b> ".repeat(3) });
    expect((await (await user.read("a")).json<Read>()).device).toBe("bTuans_Mac-2.localb bTuans_Mac-2");
    await user.put("b", "text", 0, { device: "???" });
    expect((await (await user.read("b")).json<Read>()).device).toBeNull();
  });
});

describe("colour", () => {
  it("is not an edit", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    const before = await (await user.read("a")).json<Read>();
    const reply = await user.paint("a", "yellow");
    expect(await reply.json()).toEqual({ color: "yellow" });
    expect(await (await user.read("a")).json()).toEqual(before);
    expect((await user.notes()).find((note) => note.uid === "a")!.color).toBe("yellow");
    expect(await user.backups("a")).toEqual([]);
  });

  it("refuses what is not 1 to 20 lowercase letters", async () => {
    const user = await newAccount();
    for (const color of [null, "", "Blue", "a".repeat(21), "red;", 3]) {
      const reply = await user.call("PATCH", "/api/v1/notes/main", { json: { color } });
      expect(await error(reply)).toEqual([422, "invalid color"]);
    }
  });

  it("creates nothing for an unknown uid, and refuses a deleted note", async () => {
    const user = await newAccount();
    expect(await error(await user.paint("nothing", "red"))).toEqual([404, "no such note"]);
    expect(await user.count("uid = 'nothing'")).toBe(0);
    await user.save("a", "text");
    await user.remove("a");
    expect(await error(await user.paint("a", "red"))).toEqual([410, "note deleted"]);
  });
});

describe("delete", () => {
  it("hides the note, and answers 410 also to its last version", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    const reply = await user.remove("a");
    expect([reply.status, await reply.json()]).toEqual([200, { deleted: true }]);
    expect((await user.notes()).map((note) => note.uid)).toEqual(["main"]);
    expect(await error(await user.read("a", { headers: { "If-None-Match": '"1"' } }))).toEqual([410, "note deleted"]);
  });

  it("may be repeated, or name no note", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    for (const uid of ["a", "a", "never"]) expect((await user.remove(uid)).status).toBe(200);
    expect(await user.count("uid = 'never'")).toBe(0);
  });

  it("never deletes main", async () => {
    const user = await newAccount();
    expect((await user.remove("main")).status).toBe(403);
    expect((await user.read("main")).status).toBe(200);
  });

  it("is undone by changed text, not by the same text", async () => {
    const user = await newAccount();
    await user.save("a", "text");
    await user.remove("a");
    expect(await user.save("a", "text", 1)).toMatchObject({ version: 1 });
    expect((await user.read("a")).status).toBe(410);
    expect(await (await user.put("a", "text again", 1)).json<Saved>()).toMatchObject({ version: 2 });
    expect(await user.content("a")).toBe("text again");
  });
});

describe("what is refused as wrong", () => {
  it.each([
    ["content", { base_version: 0 }],
    ["content", { content: 5, base_version: 0 }],
    ["content", { content: "half \ud800 a pair", base_version: 0 }],
    ["base_version", { content: "x" }],
    ["base_version", { content: "x", base_version: -1 }],
    ["base_version", { content: "x", base_version: 1.5 }],
    ["base_version", { content: "x", base_version: "0" }],
    ["kind", { content: "x", base_version: 0, kind: "list" }],
    ["kind", { content: "x", base_version: 0, kind: null }],
    ["body", [1, 2]],
  ])("a wrong %s: %j", async (field, json) => {
    const user = await newAccount();
    const reply = await user.call("PUT", "/api/v1/notes/a", { json });
    expect(await error(reply)).toEqual([422, `invalid ${field}`]);
    expect(await user.count()).toBe(1);
  });

  it("a body that is not JSON", async () => {
    const user = await newAccount();
    const reply = await user.call("PUT", "/api/v1/notes/a", {
      body: "{not json",
      headers: { "Content-Type": "application/json" },
    });
    expect(await error(reply)).toEqual([422, "invalid body"]);
  });

  it.each(["A", "a_b", "a.b", "%20", "a%2Fb", "x".repeat(37)])("the uid %s", async (uid) => {
    const user = await newAccount();
    for (const reply of [
      await user.read(uid),
      await user.put(uid, "text"),
      await user.paint(uid, "red"),
      await user.remove(uid),
    ]) {
      expect(await error(reply)).toEqual([422, "invalid uid"]);
    }
  });

  it("takes a uid of 36 characters", async () => {
    const user = await newAccount();
    await user.save("0123456789-abcdefghij-0123456789-abc", "text");
  });

  it("a PUT or PATCH that is not application/json", async () => {
    const user = await newAccount();
    for (const method of ["PUT", "PATCH"]) {
      const reply = await user.call(method, "/api/v1/notes/a", {
        body: "{}",
        headers: { "Content-Type": "text/plain" },
      });
      expect(reply.status).toBe(415);
    }
    const reply = await user.put("a", "text", 0, {}, { headers: { "Content-Type": "application/json; charset=utf-8" } });
    expect(reply.status).toBe(200);
  });

  it("a body over 1 MB, with or without a stated length", async () => {
    const user = await newAccount();
    const body = JSON.stringify({ content: "x".repeat(1_100_000), base_version: 0 });
    const headers = { "Content-Type": "application/json" };
    const stated = await user.call("PUT", "/api/v1/notes/a", {
      body,
      headers: { ...headers, "Content-Length": String(body.length) },
    });
    expect(stated.status).toBe(413);
    const streamed = await user.call("PUT", "/api/v1/notes/a", { body: new Blob([body]).stream(), headers });
    expect(await error(streamed)).toEqual([413, "request too large"]);
  });
});
