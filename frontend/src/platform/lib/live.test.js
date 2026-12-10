import { describe, expect, it } from "vitest";
import { envFor, hhmm, liveView } from "./live.js";

// Shape of GET /api/platform (backend/platform_stats.py)
const answer = (prod) => ({
  available: true,
  stale: false,
  updated: 1796900000, // 2026-12-10 10:53:20 UTC
  cluster: { nodes: 3, awake_since: 1796889000 }, // 07:50 UTC
  envs: { prod },
});
const prod = {
  frontend: { version: "7d600d5", pods: 2 },
  backend: { version: "7d600d5", pods: 2 },
  requests_per_min: 12.345,
  p95_ms: 41.6,
  error_pct: 0.5,
};

describe("hhmm and envFor", () => {
  it("formats unix seconds as HH:MM in UTC", () => {
    expect(hhmm(1796900000)).toBe("10:53");
  });

  it("reports dev on dev.<domain> and prod everywhere else", () => {
    expect(envFor("dev.eks.nt-nick.link")).toBe("dev");
    expect(envFor("eks.nt-nick.link")).toBe("prod");
    expect(envFor("localhost")).toBe("prod");
  });
});

describe("liveView", () => {
  it("builds the hero's texts from a live answer", () => {
    expect(liveView(answer(prod), "prod")).toEqual({
      label: "LIVE · 10:53 UTC",
      since: "up since 07:50 UTC · 3 nodes · sleeps at 22:00 UTC",
      frontendVersion: "7d600d5",
      backendVersion: "7d600d5",
      frontendPods: "2 pods ready",
      backendPods: "2 pods ready",
      requestsPerMin: "12.3",
      p95: "42 ms",
      errors: "0.50%",
      podsTotal: "4",
    });
  });

  it("says STALE when the backend served its cached answer", () => {
    expect(liveView({ ...answer(prod), stale: true }, "prod").label).toBe("STALE · 10:53 UTC");
  });

  it("leaves out 'up since' when the start time is unknown", () => {
    const d = { ...answer(prod), cluster: { nodes: 2, awake_since: null } };
    expect(liveView(d, "prod").since).toBe("2 nodes · sleeps at 22:00 UTC");
  });

  it("shows — when Prometheus has no p95 or error rate (no traffic yet)", () => {
    const v = liveView(answer({ ...prod, p95_ms: null, error_pct: null }), "prod");
    expect(v.p95).toBe("—");
    expect(v.errors).toBe("—");
  });

  it("returns null when the answer has nothing for this environment", () => {
    expect(liveView(answer(prod), "dev")).toBeNull();
    expect(liveView({ ...answer(prod), envs: undefined }, "prod")).toBeNull();
  });
});
