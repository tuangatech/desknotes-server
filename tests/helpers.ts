// tests/helpers.ts
// Test accounts and invitations, and requests to the app.

import { env } from "cloudflare:workers";
import { emailFrom, invitationSql } from "../scripts/invite-sql";
import { app } from "../src/app";
import { accountIdFromCredential, type AccountId } from "../src/auth/account-id";
import { newSessionId, sessionCookie } from "../src/auth/session";
import { hashSecret, newAccountKey, newToken } from "../src/auth/token";
import { noteCipher } from "../src/db/crypto";
import { forgetSettings } from "../src/db/settings";
import { SETTINGS, type SettingName } from "../src/settings";
import { ACCESS_ENV, accessToken } from "./access-helpers";

export { newAccountKey, newToken };

/** Where the app under test is, and so the Origin its own forms send. */
export const ORIGIN = "https://example.com";

/** Lets everything through: most tests are not about the rate limit. */
export const openLimit: RateLimit = { limit: async () => ({ success: true }) };

export interface Send {
  token?: string | undefined;
  /** Sent as JSON. */
  json?: unknown;
  /** Sent as a submitted form. */
  form?: Record<string, string>;
  body?: BodyInit;
  headers?: Record<string, string>;
  env?: Partial<Env>;
  cf?: Record<string, string>;
}

/** One request to the app, as a client would make it. */
export async function send(method: string, path: string, options: Send = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  // As Access would, in front of the admin pages.
  if (path.startsWith("/admin") && !headers.has("Cf-Access-Jwt-Assertion")) {
    headers.set("Cf-Access-Jwt-Assertion", await accessToken());
  }
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);
  let body = options.body;
  if (options.json !== undefined) {
    body = JSON.stringify(options.json);
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  }
  if (options.form) {
    body = new URLSearchParams(options.form).toString();
    headers.set("Content-Type", "application/x-www-form-urlencoded");
  }
  const init: RequestInit<RequestInitCfProperties> = { method, headers };
  if (body !== undefined) init.body = body;
  if (options.cf) init.cf = options.cf as RequestInitCfProperties;
  const request = new Request(`${ORIGIN}${path}`, init);
  return app.fetch(request, { ...env, ...ACCESS_ENV, LIMIT: openLimit, ...options.env });
}

/** The name=value of a reply's Set-Cookie, as a browser would send it back. "" when it sets none. */
export const cookieOf = (reply: Response): string => reply.headers.get("Set-Cookie")?.split(";")[0] ?? "";

/** A request from a browser with this cookie, on the server's own pages. */
export function browse(cookie: string, method: string, path: string, options: Send = {}): Promise<Response> {
  return send(method, path, { ...options, headers: { Cookie: cookie, Origin: ORIGIN, ...options.headers } });
}

/** The cookie of a new session of an account, as signing in would set it. */
export async function signInAs(id: string, signedInAt?: number, sessionId = newSessionId()): Promise<string> {
  const version = await env.DB.prepare("SELECT session_version FROM accounts WHERE id = ?1")
    .bind(id)
    .first<number>("session_version");
  return (await sessionCookie(env.SESSION_SECRET, id, version!, signedInAt === undefined ? undefined : { id: sessionId, signedInAt })).split(";")[0]!;
}

/** One column or more of an account's row. */
export function accountRow(id: string) {
  return env.DB.prepare("SELECT * FROM accounts WHERE id = ?1").bind(id).first<Record<string, string | number | null>>();
}

/** Puts an account in a state, as an admin or the user would. */
export async function setState(id: string, status: string, more: { deletedBy?: "user" | "admin" } = {}): Promise<void> {
  await env.DB.prepare(
    `UPDATE accounts SET status = ?2, deleted_by = ?3,
            delete_after = IIF(?2 = 'deleting', datetime('now', '+7 days'), NULL),
            suspended_at = IIF(?2 = 'suspended', datetime('now'), suspended_at)
      WHERE id = ?1`,
  )
    .bind(id, status, more.deletedBy ?? null)
    .run();
}

/** An invitation made as `npm run invite` makes it. `accountId` is null when none was stored. */
export async function invite(address = `${crypto.randomUUID()}@example.com`) {
  const code = newToken().slice(3);
  const statements = invitationSql({
    accountId: crypto.randomUUID(),
    email: emailFrom(address)!,
    codeHash: await hashSecret(code),
  });
  const results = await env.DB.batch<{ status: string }>(statements.map((sql) => env.DB.prepare(sql)));
  const account = await env.DB.prepare("SELECT id FROM accounts WHERE email = ?1")
    .bind(emailFrom(address))
    .first<string>("id");
  return { code, email: emailFrom(address)!, accountId: account, status: results.at(-1)!.results[0]?.status ?? null };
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
  const cookie = await signInAs(id);
  const note = (uid: string) => `/api/v1/notes/${uid}`;

  return {
    id,
    email: `${id}@example.com`,
    token,
    call,
    /** The web session made with the account. A new key or signing out ends it. */
    cookie,
    web: (method: string, path: string, options: Send = {}) => browse(cookie, method, path, options),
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
