// src/api/etag.ts
// ETags of the two reads (spec 6.2).

/** A hash of a whole reply, quoted. */
export async function hashTag(body: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return `"${new Uint8Array(digest, 0, 16).toBase64({ alphabet: "base64url", omitPadding: true })}"`;
}

/** Whether If-None-Match names this tag. Weak forms and lists count: Cloudflare makes tags weak. */
export function matches(ifNoneMatch: string | undefined, tag: string): boolean {
  return !!ifNoneMatch && ifNoneMatch.split(",").some((one) => one.trim().replace(/^W\//, "") === tag);
}
