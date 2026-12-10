// The page's side of the visitor API (backend visitors.py): guestbook + game play counters.
// Pure functions + fetch passed in, so everything here is unit-tested without a browser.
// Without a backend (local dev, the static CloudFront copy) every call degrades quietly:
// the page keeps its sample wall and sample counters.

export const NAME_MAX = 32;
export const MESSAGE_MAX = 200;
export const ROLES = ["Recruiter", "Engineer", "Student", "Just curious"];

// Form fields → request body, or an error to show. Same rules as the backend (it checks again).
export function messageBody({ name, role, message, isPrivate, website }) {
  const n = (name || "").trim();
  const m = (message || "").trim();
  if (!n || !m) return { error: "nickname and message are required" };
  if (n.length > NAME_MAX) return { error: `nickname: at most ${NAME_MAX} characters` };
  if (m.length > MESSAGE_MAX) return { error: `message: at most ${MESSAGE_MAX} characters` };
  if (!ROLES.includes(role)) return { error: "pick who you are" };
  return { body: { name: n, role, message: m, public: !isPrivate, website: website || "" } };
}

// POST the message; always resolves to { ok, title, text } for a toast.
export async function sendMessage(fetchFn, body) {
  let r;
  try {
    r = await fetchFn("/api/guestbook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, title: "✕ Offline", text: "the site's backend is not running right now, try later" };
  }
  if (r.status === 201) {
    return body.public
      ? { ok: true, title: "✓ Sent", text: "it shows on the wall once I have approved it" }
      : { ok: true, title: "✓ Sent privately", text: "only I can read it, it is never shown on the site" };
  }
  if (r.status === 429) {
    const minutes = Math.ceil(Number(r.headers.get("Retry-After") || 600) / 60);
    return { ok: false, title: "✕ Slow down", text: `3 messages per 10 minutes: try again in ${minutes} min` };
  }
  if (r.status === 400) {
    const d = await r.json().catch(() => ({}));
    return { ok: false, title: "✕ Not sent", text: d.error || "check the fields" };
  }
  return { ok: false, title: "✕ Not sent", text: "the site's backend is not running right now, try later" };
}

// The approved public messages, or null when there is no backend (keep the sample wall).
export async function loadWall(fetchFn) {
  try {
    const r = await fetchFn("/api/guestbook", { cache: "no-store" });
    if (!r.ok) return null;
    const d = await r.json();
    return Array.isArray(d.messages) ? d.messages : null;
  } catch {
    return null;
  }
}

// "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago"
export function ago(iso, now = Date.now()) {
  const min = Math.floor((now - new Date(iso).getTime()) / 60000);
  if (!(min >= 1)) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

// Real finished-game counts per scenario, or null (keep the sample numbers).
export async function loadPlays(fetchFn) {
  try {
    const r = await fetchFn("/api/plays/stats");
    if (!r.ok) return null;
    const d = await r.json();
    return Object.fromEntries(Object.entries(d).map(([id, c]) => [id, Number(c?.finished) || 0]));
  } catch {
    return null;
  }
}

// Fire and forget: a counter that fails to count must never break the game.
export function sendPlay(fetchFn, scenario, event) {
  return fetchFn("/api/plays", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scenario, event }),
    keepalive: true,
  }).catch(() => {});
}
