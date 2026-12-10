import { describe, expect, it, vi } from "vitest";
import { ago, loadPlays, loadWall, messageBody, sendMessage, sendPlay } from "./visitors.js";

const res = (status, data = {}, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => data,
  headers: { get: (k) => headers[k] ?? null },
});
const form = (over = {}) => ({ name: " Ada ", role: "Engineer", message: " hi ", isPrivate: false, ...over });

describe("messageBody", () => {
  it("trims and builds the request body", () => {
    expect(messageBody(form())).toEqual({ body: { name: "Ada", role: "Engineer", message: "hi", public: true, website: "" } });
  });
  it("private means public: false", () => {
    expect(messageBody(form({ isPrivate: true })).body.public).toBe(false);
  });
  it("passes the honeypot on (the backend drops it)", () => {
    expect(messageBody(form({ website: "x" })).body.website).toBe("x");
  });
  it.each([
    [{ name: "  " }, "required"],
    [{ message: "" }, "required"],
    [{ name: "x".repeat(33) }, "nickname"],
    [{ message: "x".repeat(201) }, "message"],
    [{ role: "Hacker" }, "who you are"],
  ])("refuses %o", (over, error) => {
    expect(messageBody(form(over)).error).toContain(error);
  });
});

describe("sendMessage", () => {
  const body = { name: "Ada", role: "Engineer", message: "hi", public: true, website: "" };
  it("posts JSON to the guestbook", async () => {
    const f = vi.fn().mockResolvedValue(res(201));
    expect((await sendMessage(f, body)).ok).toBe(true);
    const [url, opt] = f.mock.calls[0];
    expect(url).toBe("/api/guestbook");
    expect(opt.method).toBe("POST");
    expect(JSON.parse(opt.body)).toEqual(body);
  });
  it("says public vs private", async () => {
    const f = vi.fn().mockResolvedValue(res(201));
    expect((await sendMessage(f, body)).text).toContain("approved");
    expect((await sendMessage(f, { ...body, public: false })).text).toContain("never shown");
  });
  it("429 says how long to wait", async () => {
    const r = await sendMessage(vi.fn().mockResolvedValue(res(429, {}, { "Retry-After": "600" })), body);
    expect(r).toMatchObject({ ok: false, title: "✕ Slow down" });
    expect(r.text).toContain("10 min");
  });
  it("400 shows the backend's reason", async () => {
    const r = await sendMessage(vi.fn().mockResolvedValue(res(400, { error: "name: 1 to 32 characters" })), body);
    expect(r.text).toBe("name: 1 to 32 characters");
  });
  it("400 without a body still answers", async () => {
    const bad = { ...res(400), json: async () => { throw new Error("no json"); } };
    expect((await sendMessage(vi.fn().mockResolvedValue(bad), body)).text).toBe("check the fields");
  });
  it.each([["server error", vi.fn().mockResolvedValue(res(503))], ["offline", vi.fn().mockRejectedValue(new Error("down"))]])(
    "%s → backend not running",
    async (_, f) => {
      const r = await sendMessage(f, body);
      expect(r.ok).toBe(false);
      expect(r.text).toContain("not running");
    },
  );
});

describe("loadWall", () => {
  it("returns the messages", async () => {
    const m = [{ id: 1, name: "Ada", role: "Engineer", message: "hi", created_at: "2026-12-10T10:00:00Z" }];
    expect(await loadWall(vi.fn().mockResolvedValue(res(200, { messages: m })))).toEqual(m);
  });
  it.each([
    ["no backend (404)", vi.fn().mockResolvedValue(res(404))],
    ["offline", vi.fn().mockRejectedValue(new Error("down"))],
    ["unexpected shape", vi.fn().mockResolvedValue(res(200, { nope: 1 }))],
  ])("%s → null (keep the sample wall)", async (_, f) => {
    expect(await loadWall(f)).toBeNull();
  });
});

describe("ago", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  it.each([
    ["2026-12-10T11:59:40Z", "just now"],
    ["2026-12-10T12:05:00Z", "just now"], // clock skew: never "-5 min ago"
    ["2026-12-10T11:55:00Z", "5 min ago"],
    ["2026-12-10T09:00:00Z", "3 h ago"],
    ["2026-12-09T10:00:00Z", "yesterday"],
    ["2026-12-06T12:00:00Z", "4 days ago"],
    ["not a date", "just now"],
  ])("%s → %s", (iso, text) => {
    expect(ago(iso, now)).toBe(text);
  });
});

describe("loadPlays", () => {
  it("returns finished games per scenario", async () => {
    const stats = { ship: { started: 9, finished: 4, failed: 0 }, storage: { started: 2, finished: 0, failed: 1 } };
    expect(await loadPlays(vi.fn().mockResolvedValue(res(200, stats)))).toEqual({ ship: 4, storage: 0 });
  });
  it.each([
    ["no backend", vi.fn().mockResolvedValue(res(404))],
    ["offline", vi.fn().mockRejectedValue(new Error("down"))],
  ])("%s → null (keep the sample numbers)", async (_, f) => {
    expect(await loadPlays(f)).toBeNull();
  });
});

describe("sendPlay", () => {
  it("posts the event", async () => {
    const f = vi.fn().mockResolvedValue(res(204));
    await sendPlay(f, "ship", "finished");
    const [url, opt] = f.mock.calls[0];
    expect(url).toBe("/api/plays");
    expect(JSON.parse(opt.body)).toEqual({ scenario: "ship", event: "finished" });
    expect(opt.keepalive).toBe(true);
  });
  it("never throws, even offline", async () => {
    await expect(sendPlay(vi.fn().mockRejectedValue(new Error("down")), "ship", "started")).resolves.toBeUndefined();
  });
});
