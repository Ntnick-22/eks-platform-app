// Live data from GET /api/platform (Prometheus behind the backend) → the text the hero shows.
// Pure: main.js puts the strings on the page.

// Unix seconds → "HH:MM" in UTC
export const hhmm = (sec) => new Date(sec * 1000).toISOString().slice(11, 16);

// Which environment this page reports on: dev.<domain> → dev, everything else → prod
export const envFor = (hostname) => (hostname.startsWith("dev.") ? "dev" : "prod");

// The hero's texts for one environment, or null when the answer has nothing for it.
export function liveView(d, env) {
  const e = d.envs?.[env];
  if (!e) return null;
  const since = d.cluster.awake_since ? `up since ${hhmm(d.cluster.awake_since)} UTC · ` : "";
  return {
    label: `${d.stale ? "STALE" : "LIVE"} · ${hhmm(d.updated)} UTC`,
    since: `${since}${d.cluster.nodes} nodes · sleeps at 22:00 UTC`,
    frontendVersion: e.frontend.version,
    backendVersion: e.backend.version,
    frontendPods: `${e.frontend.pods} pods ready`,
    backendPods: `${e.backend.pods} pods ready`,
    requestsPerMin: e.requests_per_min.toFixed(1),
    p95: e.p95_ms == null ? "—" : `${Math.round(e.p95_ms)} ms`,
    errors: e.error_pct == null ? "—" : `${e.error_pct.toFixed(2)}%`,
    podsTotal: String(e.frontend.pods + e.backend.pods),
  };
}
