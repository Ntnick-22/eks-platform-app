// "Latest on main" rows: GitHub API answers → what the row shows. Pure, no fetch.

// The line worth showing from a commit message: the first non-empty line that is not GitHub's
// "Merge pull request #N from …" (for a merge, that is the PR title on the line below).
export function commitTitle(message) {
  const lines = message.split("\n");
  const useful = lines.find((l) => l.trim() && !l.startsWith("Merge pull request"));
  return useful?.trim() || lines[0];
}

// CI status of a commit from its check runs: running beats failed beats passed.
export function ciStatus(runs) {
  if (runs.some((r) => r.status !== "completed")) return "… CI running";
  if (runs.some((r) => ["failure", "timed_out", "cancelled"].includes(r.conclusion))) return "✕ CI";
  return "✓ CI";
}
