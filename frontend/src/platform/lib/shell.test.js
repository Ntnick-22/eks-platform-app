import { describe, expect, it } from "vitest";
import { lev, splitAnd, suggest, tokenize } from "./shell.js";

describe("tokenize", () => {
  it("splits on spaces and keeps a quoted commit message as one word", () => {
    expect(tokenize('git commit -m "new header"')).toEqual(["git", "commit", "-m", "new header"]);
  });

  it("accepts single quotes and extra spaces", () => {
    expect(tokenize("  git   commit -m 'fix: typo'  ")).toEqual(["git", "commit", "-m", "fix: typo"]);
  });

  it("returns no words for an empty line", () => {
    expect(tokenize("   ")).toEqual([]);
  });
});

describe("splitAnd", () => {
  it("runs several commands joined with &&", () => {
    expect(splitAnd("git add . && git commit -m x && git push")).toEqual([
      "git add .",
      "git commit -m x",
      "git push",
    ]);
  });

  it("does not split on && inside quotes", () => {
    expect(splitAnd('git commit -m "a && b" && git push')).toEqual(['git commit -m "a && b"', "git push"]);
  });

  it("drops empty parts", () => {
    expect(splitAnd("ls && && pwd")).toEqual(["ls", "pwd"]);
  });
});

describe("lev and suggest (did you mean …?)", () => {
  it("counts single-letter edits", () => {
    expect(lev("kubectl", "kubectl")).toBe(0);
    expect(lev("kubeclt", "kubectl")).toBe(2);
    expect(lev("", "git")).toBe(3);
  });

  it("suggests the closest command when it is at most 2 edits away", () => {
    expect(suggest("kubeclt", ["git", "kubectl", "help"])).toBe("kubectl");
    expect(suggest("gti", ["git", "kubectl", "help"])).toBe("git");
  });

  it("suggests nothing for a word that is far from every command", () => {
    expect(suggest("terraformx", ["git", "kubectl", "help"])).toBeNull();
  });
});
