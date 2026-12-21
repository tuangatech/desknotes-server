// src/api/input.ts
// Checks what a client sends (spec 6.1 and 6.4). Nothing here reaches the database unchecked.

import { KINDS, type Kind } from "../db/notes";
import type { Save } from "../db/save";
import { normalizeNewlines } from "../notes/text";

const UID = /^[a-z0-9-]{1,36}$/;
const COLOR = /^[a-z]{1,20}$/;
const DEVICE_CHARS = 32;

export const validUid = (uid: string): boolean => UID.test(uid);

/** The body as a JSON object, or null. */
export function parseObject(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(body);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The colour of a PATCH, or null when it is not one. */
export function parseColor(body: Record<string, unknown> | null): string | null {
  const color = body?.["color"];
  return typeof color === "string" && COLOR.test(color) ? color : null;
}

/** The device label, reduced to what it may hold, or null. */
function parseDevice(device: unknown): string | null {
  if (typeof device !== "string") return null;
  return device.replace(/[^A-Za-z0-9 ._-]/g, "").slice(0, DEVICE_CHARS) || null;
}

const isKind = (value: unknown): value is Kind => (KINDS as readonly unknown[]).includes(value);

/** The body of a PUT, or the name of the field that is wrong. */
export function parseSave(uid: string, body: Record<string, unknown> | null): Save | { invalid: string } {
  if (!body) return { invalid: "body" };
  const { content, base_version: baseVersion, device, kind = "note" } = body;
  // A lone surrogate could not be stored and read back as it was.
  if (typeof content !== "string" || !content.isWellFormed()) return { invalid: "content" };
  if (typeof baseVersion !== "number" || !Number.isSafeInteger(baseVersion) || baseVersion < 0) {
    return { invalid: "base_version" };
  }
  if (!isKind(kind)) return { invalid: "kind" };
  return { uid, content: normalizeNewlines(content), baseVersion, device: parseDevice(device), kind };
}
