// tests/health.test.ts
import { exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";

describe("/health", () => {
  it("answers when the database does", async () => {
    const reply = await exports.default.fetch("https://example.com/health");
    expect(reply.status).toBe(200);
    expect(reply.headers.get("Cache-Control")).toBe("no-store");
    expect(await reply.json()).toEqual({ ok: true });
  });

  it("refuses other methods", async () => {
    const reply = await exports.default.fetch("https://example.com/health", { method: "POST" });
    expect(reply.status).toBe(405);
  });

  it("is a 503, not a 4xx, when the database fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = {
      DB: {
        prepare: () => {
          throw new Error("D1 is down");
        },
      },
    } as unknown as Env;
    const reply = await worker.fetch(new Request("https://example.com/health"), broken);
    expect(reply.status).toBe(503);
    expect(await reply.json()).toEqual({ error: "server error" });
    log.mockRestore();
  });
});

describe("an unknown path", () => {
  it("is a 404 in JSON", async () => {
    const reply = await exports.default.fetch("https://example.com/api/nothing");
    expect(reply.status).toBe(404);
    expect(await reply.json()).toEqual({ error: "not found" });
  });
});
