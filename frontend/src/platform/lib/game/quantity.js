// Kubernetes resource quantities, the subset the game needs: CPU and memory.

// The error Kubernetes itself prints for a malformed quantity
export const QUANTITY_ERROR =
  "quantities must match the regular expression '^([+-]?[0-9.]+)([eEinumkKMGTP]*[-+]?[0-9]*)$'";

// CPU → millicores: "100m" → 100, "0.5" → 500, "1" → 1000; anything else → null
export function parseCpu(s) {
  const v = String(s).trim();
  let m = /^(\d+)m$/.exec(v);
  if (m) return Number(m[1]);
  m = /^\d+(\.\d+)?$/.exec(v);
  if (m) return Math.round(Number(v) * 1000);
  return null;
}

const UNITS = { "": 1, K: 1e3, M: 1e6, G: 1e9, Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3 };

// Memory → bytes: "128Mi", "1Gi", "500M", "1024"; "128MB" (not a Kubernetes unit) → null
export function parseMemory(s) {
  const m = /^(\d+)(Ki|Mi|Gi|K|M|G)?$/.exec(String(s).trim());
  return m ? Number(m[1]) * UNITS[m[2] || ""] : null;
}
