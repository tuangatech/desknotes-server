// Sends the drafts left by pages that could not: from All notes, and before signing out.

import type { connect } from "./server";
import { drafts, writeDraft, type StoredDraft } from "./store";

/** Sends one draft. True when the server has its text. */
async function send(server: ReturnType<typeof connect>, uid: string, draft: StoredDraft): Promise<boolean> {
  const { text, base, kind, color } = draft;
  const reply = await server.call("PUT", `/notes/${uid}`, {
    json: { content: text, base_version: base, kind },
  });
  if (reply.status !== 200) return false;
  if (color && Number(reply.body?.["version"]) > 0) {
    await server.call("PATCH", `/notes/${uid}`, { json: { color } });
  }
  return true;
}

/** How many were sent, and how many could not be. */
export async function sendDrafts(
  account: string,
  server: ReturnType<typeof connect>,
): Promise<{ sent: number; unsent: number }> {
  let sent = 0;
  let unsent = 0;
  for (const { uid, draft } of drafts(account)) {
    // A blank note that was never stored is nothing to keep.
    if (draft.base === 0 && !/\S/.test(draft.text)) {
      writeDraft(account, uid, null);
    } else if (await send(server, uid, draft)) {
      writeDraft(account, uid, null);
      sent += 1;
    } else {
      unsent += 1;
    }
  }
  return { sent, unsent };
}
