// PUT /api/v1/focus: the account's Focus settings (spec 6.5 and 9.5). They are read with the list.

import { Hono } from "hono";
import { setFocus } from "../db/focus";
import { loadSettings } from "../db/settings";
import { requireCredential } from "../http/auth";
import type { AppEnv } from "../http/env";
import { json, methodNotAllowed } from "../http/json";
import { parseFocus } from "../notes/focus";
import { parseObject } from "./input";
import { trackPresence } from "./presence";
import { dailyLimit, requireJson } from "./replies";

export const focus = new Hono<AppEnv>();

focus.put("/", requireCredential, trackPresence, requireJson, async (c) => {
  const settings = parseFocus(parseObject(await c.req.text()));
  if (!settings) return json({ error: "invalid focus settings" }, 422);
  const { max_writes_day } = await loadSettings(c.env.DB);
  if (!(await setFocus(c.env.DB, c.get("account"), settings, max_writes_day))) return dailyLimit();
  return json(settings);
});

focus.all("/", methodNotAllowed("PUT"));
