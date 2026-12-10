import { describe, expect, it } from "vitest";
import { ciStatus, commitTitle } from "./github.js";

describe("commitTitle", () => {
  it("shows the PR title instead of GitHub's 'Merge pull request' line", () => {
    const msg = "Merge pull request #23 from Ntnick-22/feat/live-platform-data\n\nfeat: live data on the console";
    expect(commitTitle(msg)).toBe("feat: live data on the console");
  });

  it("shows the first line of a normal commit", () => {
    expect(commitTitle("fix(frontend): typo\n\nlonger body")).toBe("fix(frontend): typo");
  });

  it("falls back to the merge line when there is nothing else", () => {
    expect(commitTitle("Merge pull request #1 from a/b")).toBe("Merge pull request #1 from a/b");
  });
});

describe("ciStatus", () => {
  const ok = { status: "completed", conclusion: "success" };

  it("passes when every check run succeeded", () => {
    expect(ciStatus([ok, ok])).toBe("✓ CI");
  });

  it("fails when any run failed, timed out or was cancelled", () => {
    for (const conclusion of ["failure", "timed_out", "cancelled"]) {
      expect(ciStatus([ok, { status: "completed", conclusion }])).toBe("✕ CI");
    }
  });

  it("says running while a run is not finished, even if another one failed", () => {
    expect(ciStatus([{ status: "completed", conclusion: "failure" }, { status: "in_progress" }])).toBe(
      "… CI running",
    );
  });
});
