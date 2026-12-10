// The side paths players hit: hints at every stage, git in every state, commands at the wrong time.
import { describe, expect, it } from "vitest";
import { Game } from "./engine.js";
import { byId } from "./scenarios.js";

const say = (g, ...cmds) => cmds.flatMap((c) => g.run(c)).map((b) => b.t || "").join("\n");
const hint = (g) => say(g, "hint");

describe("terminal basics", () => {
  it("help, objectives, clear, pwd and ls", () => {
    const g = new Game(byId("ship"));
    expect(say(g, "help")).toContain("git status");
    expect(say(g, "objectives")).toContain("○ add the version");
    expect(g.run("clear")[0].clear).toBe(true);
    expect(say(g, "pwd")).toBe("/home/visitor");
    expect(say(g, "ls")).toBe("app/");
    say(g, "cd app/");
    expect(say(g, "ls")).toBe("backend/app.py");
    expect(say(g, "cd ..", "pwd")).toBe("/home/visitor");
  });

  it("cat shows the file; cat and edit explain a missing file", () => {
    const g = new Game(byId("ship"));
    expect(say(g, "cat nope.py")).toContain("cd into app first");
    say(g, "cd app");
    expect(say(g, "cat app.py")).toContain('"version": None');
    expect(say(g, "edit nope.py")).toContain("not found   (backend/app.py)");
    expect(g.run("edit app.py")[0].edit).toBe("backend/app.py");
  });

  it("git outside a repo, unknown subcommands, nothing to push", () => {
    const g = new Game(byId("ship"));
    expect(say(g, "git status")).toContain("not a git repository");
    say(g, "cd app");
    expect(say(g, "git rebase")).toContain("not in this game");
    expect(say(g, "git push")).toBe("Everything up-to-date");
    expect(say(g, "git diff")).toBe("(no changes)");
    expect(say(g, "git add .")).toBe("nothing to add");
    expect(say(g, "git log")).toBe("");
  });

  it("git status follows the change: modified → staged → ahead", () => {
    const g = new Game(byId("ship"));
    say(g, "cd app");
    expect(say(g, "git status")).toContain("working tree clean");
    g.save("backend/app.py", { version: 'os.environ["APP_VERSION"]' });
    expect(say(g, "git status")).toContain("Changes not staged");
    expect(say(g, "git commit -m x")).toContain("use \"git add .\"");
    say(g, "git add .");
    expect(say(g, "git status")).toContain("Changes to be committed");
    expect(say(g, "git commit")).toContain("requires a value");
    say(g, "git commit -m x");
    expect(say(g, "git status")).toContain("ahead of 'origin' by 1 commit");
  });

  it("a teammate's new file shows as a new file in git diff", () => {
    const g = new Game(byId("launch"));
    say(g, "cd gitops");
    g.save("helm-charts/backend/values-prod.yaml", { max: "8" });
    const diff = say(g, "git diff");
    expect(diff).toContain("new file");
    expect(diff).toContain("+kind: Job");
    expect(diff).toContain("-  maxReplicas: 4");
  });

  it("nothing runs after the game is over", () => {
    const g = new Game(byId("ship"));
    g.over = "win";
    expect(say(g, "ls")).toContain("scenario is over");
  });
});

describe("1 · ship: hints and wrong moments", () => {
  it("gives the next step at every stage", () => {
    const g = new Game(byId("ship"));
    expect(hint(g)).toContain("cd app");
    say(g, "cd app");
    expect(hint(g)).toContain("edit app.py");
    g.save("backend/app.py", { version: 'os.getenv("APP_VERSION", "dev")' });
    expect(hint(g)).toContain("git push");
    say(g, "git add . && git commit -m v && git push");
    expect(hint(g)).toContain("curl");
    say(g, "curl https://dev.eks.nt-nick.link/api/health");
    expect(hint(g)).toContain("promote.yml");
    say(g, "gh workflow run promote.yml");
    expect(hint(g)).toContain("gh pr merge 45");
    expect(g.hints).toBe(6);
  });

  it("prod answers with the old version until the merge; merging twice is refused", () => {
    const g = new Game(byId("ship"));
    expect(say(g, "gh pr merge 45")).toContain("no pull request");
    say(g, "cd app");
    g.save("backend/app.py", { version: 'os.environ.get("APP_VERSION")' });
    say(g, "git add . && git commit -m v && git push");
    expect(say(g, "curl https://eks.nt-nick.link/api/health")).not.toContain("version");
    say(g, "gh workflow run promote.yml", "gh pr merge 45");
    expect(say(g, "gh pr merge 45")).toBe("already merged");
  });

  it("explains a version that is not the env var", () => {
    const g = new Game(byId("ship"));
    expect(g.save("backend/app.py", { version: '"1.0"' }).errors[0].error).toContain("APP_VERSION env var");
  });
});

describe("2 · launch day: hints and wrong moments", () => {
  const job = "helm-charts/backend/templates/warmup-job.yaml";

  it("gives the next step at every stage", () => {
    const g = new Game(byId("launch"));
    expect(hint(g)).toContain("cd gitops");
    say(g, "cd gitops");
    expect(hint(g)).toContain("edit values-prod.yaml");
    expect(say(g, "git add . && git commit -m x")).toContain("the ticket first");
    g.save("helm-charts/backend/values-prod.yaml", { max: "8" });
    expect(hint(g)).toContain("git push");
    say(g, "git add . && git commit -m x && git push");
    expect(hint(g)).toContain("edit warmup-job.yaml");
    g.save(job, { cpu: "0.1", memReq: "1Gi", memLim: "1Gi" });
    expect(hint(g)).toContain("git push");
    say(g, "git add . && git commit -m fix && git push");
    expect(hint(g)).toContain("gh pr merge 46");
    say(g, "gh pr merge 46");
    expect(hint(g)).toContain("kubectl get hpa");
  });

  it("refuses silly resource values", () => {
    const g = new Game(byId("launch"));
    expect(g.save(job, { cpu: "4", memReq: "128Mi", memLim: "256Mi" }).errors[0].error).toContain("more than a whole node");
    expect(g.save(job, { cpu: "abc", memReq: "128Mi", memLim: "256Mi" }).errors[0].error).toContain("quantities must match");
    expect(g.save(job, { cpu: "100m", memReq: "64Gi", memLim: "64Gi" }).errors[0].error).toContain("more than the whole node");
  });

  it("kubectl shows the cluster before and after the merge", () => {
    const g = new Game(byId("launch"));
    expect(say(g, "kubectl get hpa -n prod")).toContain("still 4");
    expect(say(g, "kubectl get pods -n prod")).not.toContain("warmup");
    expect(say(g, "kubectl describe nodes")).toContain("try:");
    expect(say(g, "gh pr merge 46")).toContain("no pull request");
  });
});

describe("3 · database: hints and wrong moments", () => {
  const tf = "live/04_data/terraform.tfvars";

  it("gives the next step at every stage", () => {
    const g = new Game(byId("storage"));
    expect(hint(g)).toContain("cd infra");
    say(g, "cd infra");
    expect(hint(g)).toContain("edit terraform.tfvars");
    expect(say(g, "git add . && git commit -m x")).toContain("nothing to commit, working tree clean");
    g.save(tf, { storage: "30" });
    expect(hint(g)).toContain("git push");
    say(g, "git add . && git commit -m x && git push");
    expect(hint(g)).toContain("forces replacement");
    g.save(tf, { db: '"app"' });
    expect(hint(g)).toContain("keep db_name");
    say(g, "git add . && git commit -m y && git push");
    expect(hint(g)).toContain("gh pr merge 52");
    say(g, "gh pr merge 52");
    expect(hint(g)).toBe("hint: approve");
    say(g, "approve");
    expect(hint(g)).toContain("aws rds");
  });

  it("answers commands at the wrong moment", () => {
    const g = new Game(byId("storage"));
    expect(say(g, "terraform apply")).toContain("runs in CI");
    expect(say(g, "approve")).toContain("merge the PR first");
    expect(say(g, "aws rds describe-db-instances")).toContain('"AllocatedStorage": 20');
    expect(g.save(tf, { storage: "x" }).errors[0].error).toContain("Invalid value");
    expect(g.save(tf, { storage: "20" }).errors[0].error).toContain("today's size");
    expect(g.save(tf, { db: "app" }).errors[0].error).toContain("quoted");
  });

  it("does not merge or apply twice", () => {
    const g = new Game(byId("storage"));
    g.save(tf, { storage: "30" });
    g.save(tf, { db: '"app"' }); // fixed before the first push: the plan is safe straight away
    expect(say(g, "cd infra", "git add . && git commit -m x && git push")).toContain("0 to destroy");
    say(g, "gh pr merge 52", "approve");
    expect(say(g, "gh pr merge 52")).toBe("already merged");
    expect(say(g, "approve")).toBe("already applied");
  });
});

describe("4 · bad release: hints and wrong moments", () => {
  it("gives the next step at every stage", () => {
    const g = new Game(byId("incident"));
    expect(hint(g)).toContain("rollouts get");
    say(g, "kubectl argo rollouts get rollout backend-prod -n prod");
    expect(hint(g)).toContain("kubectl logs");
    say(g, "kubectl logs backend-prod-5d8f9-x7k2p -n prod");
    expect(hint(g)).toContain("cd app");
    say(g, "cd app");
    expect(hint(g)).toContain("git revert 9c1d2e3");
    say(g, "git revert 9c1d2e3");
    expect(hint(g)).toBe("hint: git push");
    say(g, "git push");
    expect(hint(g)).toContain("promote.yml");
    say(g, "gh workflow run promote.yml");
    expect(hint(g)).toContain("gh pr merge 45");
    say(g, "gh pr merge 45");
    expect(hint(g)).toContain("curl https://eks.nt-nick.link");
  });

  it("answers commands at the wrong moment", () => {
    const g = new Game(byId("incident"));
    expect(say(g, "kubectl logs")).toContain("which pod?");
    expect(say(g, "git revert 9c1d2e3")).toContain("cd app first");
    expect(say(g, "kubectl get nodes")).toContain("try:");
    expect(say(g, "curl https://eks.nt-nick.link/api/health")).toContain("ship the fix");
    say(g, "cd app", "git revert 9c1d2e3");
    expect(say(g, "git revert 9c1d2e3")).toBe("already reverted");
    say(g, "git push");
    expect(say(g, "curl https://dev.eks.nt-nick.link/api/health")).toContain("b7e4f10");
  });
});
