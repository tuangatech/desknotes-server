// What the admin pages share.

import type { Context } from "hono";
import { html } from "hono/html";
import type { AppEnv } from "../http/env";
import { page, type Html } from "../web/page";

export const adminPage = (c: Context<AppEnv>, title: string, path: string, body: Html, data?: unknown, status = 200) =>
  page(c, title, body, { nav: "admin", layout: "admin", current: path, app: "admin", data, status });

export const badge = (text: string, look: "ok" | "warn" | "bad" | "") => html`<span class="badge ${look}">${text}</span>`;

export const STATE_LOOK = { active: "ok", invited: "", suspended: "bad", deleting: "warn" } as const;

/** A table; the columns named in `numeric` are set to the right. */
export function table(head: string[], rows: (Html | string | number)[][], numeric: number[] = []): Html {
  const look = (at: number) => (numeric.includes(at) ? "num" : "");
  return html`<div class="scroll"><table>
<thead><tr>${head.map((name, at) => html`<th class="${look(at)}">${name}</th>`)}</tr></thead>
<tbody>${rows.map((row) => html`<tr>${row.map((value, at) => html`<td class="${look(at)}">${value}</td>`)}</tr>`)}</tbody>
</table></div>`;
}
