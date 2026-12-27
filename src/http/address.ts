// src/http/address.ts
// The part of a client address that one person controls, for a rate limit. An IPv4 address is one
// connection, but an IPv6 customer is given a whole /64 (2^64 addresses) and could use a new one for
// every request, so a limit by the whole address would never be reached. Pure: also used by ping/.

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const HEXTET = /^[0-9a-f]{1,4}$/;

/** The eight 16-bit groups of an IPv6 address, or null when the text is not one. */
function groupsOf(address: string): number[] | null {
  let text = address.toLowerCase().split("%")[0]!;
  // A tail such as ::ffff:192.0.2.1 is two groups written as an IPv4 address.
  const tail = text.slice(text.lastIndexOf(":") + 1);
  if (IPV4.test(tail)) {
    const bytes = tail.split(".").map(Number);
    if (bytes.some((byte) => byte > 255)) return null;
    text = `${text.slice(0, text.lastIndexOf(":") + 1)}${((bytes[0]! << 8) | bytes[1]!).toString(16)}:${((bytes[2]! << 8) | bytes[3]!).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const side = (part: string) => (part === "" ? [] : part.split(":"));
  const head = side(halves[0]!);
  const rest = halves.length === 2 ? side(halves[1]!) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...rest];
  return all.every((group) => HEXTET.test(group)) ? all.map((group) => parseInt(group, 16)) : null;
}

/**
 * What a limit counts by: an IPv4 address whole; an IPv6 address as its /64 prefix; an IPv4 address
 * written in IPv6 (::ffff:192.0.2.1) as the IPv4 address. Anything not understood is used as it is,
 * and no address at all is "unknown".
 */
export function addressGroup(address: string | null | undefined): string {
  if (!address) return "unknown";
  if (IPV4.test(address)) return address;
  const groups = groupsOf(address);
  if (!groups) return address;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return `${groups[6]! >> 8}.${groups[6]! & 255}.${groups[7]! >> 8}.${groups[7]! & 255}`;
  }
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(":")}::/64`;
}
