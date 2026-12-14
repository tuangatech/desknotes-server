// src/web/page.ts
// The frame of every page. Text goes in only through hono's html tag, which escapes it, and there
// are no inline scripts or styles: the Content Security Policy refuses them.

import { html } from "hono/html";

export type Html = ReturnType<typeof html>;

export interface PageOptions {
  status?: number;
  /** A Set-Cookie for this reply. */
  cookie?: string;
  /** A script in public/, such as "/account.js". */
  script?: string;
}

/** A page, which no cache may keep. */
export async function page(title: string, body: Html, { status = 200, cookie, script }: PageOptions = {}) {
  const document = await html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · DeskNotes</title>
<link rel="stylesheet" href="/site.css">
</head>
<body>
<main>
<h1>${title}</h1>
${body}
</main>
${script ? html`<script src="${script}" type="module"></script>` : ""}
</body>
</html>`;
  const headers = new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  if (cookie) headers.set("Set-Cookie", cookie);
  return new Response(String(document), { status, headers });
}

/** A page that only says something, with a link onwards. */
export function message(title: string, text: string, status: number, link: [string, string] = ["/account", "Your account"]) {
  return page(title, html`<p>${text}</p><p><a href="${link[0]}">${link[1]}</a></p>`, { status });
}

/** Sends the browser to another page, with a GET. */
export function redirect(location: string, cookie?: string): Response {
  const headers = new Headers({ Location: location });
  if (cookie) headers.set("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

/** A stored time, shown in UTC until account.js puts it in the viewer's time zone. */
export function time(stored: string): Html {
  return html`<time datetime="${stored.replace(" ", "T")}Z">${stored.slice(0, 16)} UTC</time>`;
}

/** A count of bytes, as KB or MB. */
export function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${Number((bytes / (1024 * 1024)).toFixed(1))} MB`;
}
