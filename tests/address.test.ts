// tests/address.test.ts
// What a rate limit counts by (src/http/address.ts): an IPv6 customer owns a whole /64, so it is the prefix that counts.

import { describe, expect, it } from "vitest";
import { addressGroup } from "../src/http/address";

describe("addressGroup", () => {
  it("keeps an IPv4 address whole", () => {
    expect(addressGroup("203.0.113.7")).toBe("203.0.113.7");
  });

  it("reduces an IPv6 address to its /64, so that a new address in the same network is the same caller", () => {
    expect(addressGroup("2001:db8:abcd:12:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:abcd:12::/64");
    expect(addressGroup("2001:db8:abcd:12:1:2:3:4")).toBe(addressGroup("2001:db8:abcd:12:ffff:ffff:ffff:ffff"));
    expect(addressGroup("2001:db8:abcd:13::1")).not.toBe(addressGroup("2001:db8:abcd:12::1"));
  });

  it("reads the short forms and capitals as the same address", () => {
    expect(addressGroup("2001:DB8::1")).toBe("2001:db8:0:0::/64");
    expect(addressGroup("2001:db8:0:0:0:0:0:1")).toBe("2001:db8:0:0::/64");
    expect(addressGroup("::1")).toBe("0:0:0:0::/64");
    expect(addressGroup("::")).toBe("0:0:0:0::/64");
    expect(addressGroup("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(addressGroup("1:2:3:4:5:6:7::")).toBe("1:2:3:4::/64");
  });

  it("counts an IPv4 address written in IPv6 as the IPv4 address", () => {
    expect(addressGroup("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(addressGroup("::FFFF:c000:201")).toBe("192.0.2.1");
  });

  it("uses what it does not understand as it is, and says unknown for nothing", () => {
    expect(addressGroup("not an address")).toBe("not an address");
    expect(addressGroup("1:2:3")).toBe("1:2:3");
    expect(addressGroup("1::2::3")).toBe("1::2::3");
    expect(addressGroup("2001:db8::g")).toBe("2001:db8::g");
    expect(addressGroup("::ffff:999.0.0.1")).toBe("::ffff:999.0.0.1");
    expect(addressGroup(null)).toBe("unknown");
    expect(addressGroup(undefined)).toBe("unknown");
    expect(addressGroup("")).toBe("unknown");
  });
});
