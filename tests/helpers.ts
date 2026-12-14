// tests/helpers.ts
// Test accounts, and requests to the app.

import { env } from "cloudflare:workers";
import { app } from "../src/app";
import { accountIdFromCredential, type AccountId } from "../src/auth/account-id";
import { hashSecret } from "../src/auth/token";
import { noteCipher } from "../src/db/crypto";
import { forgetSettings } from "../src/db/settings";
import type { SettingName } from "../src/settings";

/** Lets everything through: most tests are not about the rate limit. */
export const openLimit: RateLimit = { limit: async () => ({ success: true }) };

export interface Send {
  token?: string | undefined;
  /** Sent as JSON. */
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
  env?: Partial<Env>;
  cf?: Record<string, string>;
}

/** One request to the app, as a client would make it. */
export function send(method: string, path: string, options: Send = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);
  let body = options.body;
  if (options.json !== undefined) {
    body = JSON.stringify(options.json);
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  }
  const init: RequestInit<RequestInitCfProperties> = { method, headers };
  if (body !== undefined) init.body = body;
  if (options.cf) init.cf = options.cf as RequestInitCfProperties;
  const request = new Request(`https://example.com${path}`, init);
  return Promise.resolve(app.fetch(request, { ...env, LIMIT: openLimit, ...options.env }));
}

export function newToken(): string {
  return `dn_${crypto.getRandomValues(new Uint8Array(32)).toBase64({ alphabet: "base64url", omitPadding: true })}`;
}

export interface Saved {
  version: number;
  updated_at: string | null;
  conflict: boolean;
  backup_id: number | null;
}

export interface Listed {
  account: string;
  client: Record<string, unknown>;
  notes: {
    uid: string;
    title: string;
    version: number;
    updated_at: string;
    device: string | null;
    color: string | null;
    kind: string;
  }[];
}

export interface Read {
  content: string;
  version: number;
  updated_at: string;
  device: string | null;
  kind: string;
}

/** A new active account with its "main" note and one token, and the calls made with it. */
export async function newAccount() {
  const id = accountIdFromCredential(crypto.randomUUID());
  const token = newToken();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO accounts (id, email, status) VALUES (?1, ?2, 'active')").bind(id, `${id}@example.com`),
    env.DB.prepare("INSERT INTO notes (account_id, uid) VALUES (?1, 'main')").bind(id),
    env.DB.prepare("INSERT INTO tokens (hash, id, account_id, name) VALUES (?1, ?2, ?3, 'test')").bind(
      await hashSecret(token),
      crypto.randomUUID(),
      id,
    ),
  ]);

  const call = (method: string, path: string, options: Send = {}) => send(method, path, { token, ...options });
  const note = (uid: string) => `/api/v1/notes/${uid}`;

  return {
    id,
    token,
    call,
    list: (options?: Send) => call("GET", "/api/v1/notes", options),
    read: (uid: string, options?: Send) => call("GET", note(uid), options),
    put: (uid: string, content: string, baseVersion = 0, more: Record<string, unknown> = {}, options: Send = {}) =>
      call("PUT", note(uid), { json: { content, base_version: baseVersion, ...more }, ...options }),
    remove: (uid: string, options?: Send) => call("DELETE", note(uid), options),
    paint: (uid: string, color: string, options?: Send) => call("PATCH", note(uid), { json: { color }, ...options }),
    /** Saves, and expects it to be stored. */
    async save(uid: string, content: string, baseVersion = 0): Promise<Saved> {
      const reply = await this.put(uid, content, baseVersion);
      if (reply.status !== 200) throw new Error(`save: ${reply.status} ${await reply.text()}`);
      return reply.json<Saved>();
    },
    async content(uid: string): Promise<string> {
      return (await (await this.read(uid)).json<Read>()).content;
    },
    notes: async () => (await (await call("GET", "/api/v1/notes")).json<Listed>()).notes,
    backups: (uid: string) => backupsOf(id, uid),
    /** How many notes there are, deleted ones included. */
    async count(where = "1"): Promise<number> {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM notes WHERE account_id = ?1 AND ${where}`)
        .bind(id)
        .first<{ n: number }>();
      return row!.n;
    },
  };
}

/** The backups of one note, oldest first, decrypted. */
export async function backupsOf(account: AccountId, uid: string) {
  const { results } = await env.DB.prepare(
    "SELECT id, content, title, chars, version, replaced_at FROM backups WHERE account_id = ?1 AND note_uid = ?2 ORDER BY id",
  )
    .bind(account, uid)
    .all<{ id: number; content: string; title: string; chars: number; version: number; replaced_at: string }>();
  const cipher = noteCipher(env);
  return Promise.all(
    results.map(async (row) => ({ ...row, text: await cipher.decrypt(account, uid, "text", row.content) })),
  );
}

/** Changes a setting, as the admin page will. */
export async function setSetting(name: SettingName, value: number | string): Promise<void> {
  await env.DB.prepare("INSERT OR REPLACE INTO settings (name, value) VALUES (?1, ?2)").bind(name, String(value)).run();
  forgetSettings();
}

export async function resetSettings(): Promise<void> {
  await env.DB.prepare("DELETE FROM settings").run();
  forgetSettings();
}
