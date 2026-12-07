import { describe, expect, it, vi } from "vitest";

import { fetchCountries, GeoipUnavailable, hostOf } from "@/lib/geoip";

describe("geoip", () => {
  it("takes the host out of peer addresses", () => {
    expect(hostOf("203.0.113.24")).toBe("203.0.113.24");
    expect(hostOf("203.0.113.24:8621")).toBe("203.0.113.24");
    expect(hostOf("[2001:db8::1]:8621")).toBe("2001:db8::1");
    expect(hostOf("2001:db8::1")).toBe("2001:db8::1");
  });

  it("reports a server without a database", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "geoip_unavailable" }, { status: 503 })),
    );
    await expect(fetchCountries(["203.0.113.24"])).rejects.toBeInstanceOf(GeoipUnavailable);
    vi.unstubAllGlobals();
  });
});
