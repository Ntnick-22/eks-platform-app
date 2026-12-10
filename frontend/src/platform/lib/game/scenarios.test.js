import { describe, expect, it } from "vitest";
import { Game } from "./engine.js";
import { byId, SCENARIOS } from "./scenarios.js";

// Run commands, return everything printed (one string) and the raw beats
function play(g, ...cmds) {
  const beats = cmds.flatMap((c) => g.run(c));
  return { text: beats.map((b) => b.t || "").join("\n"), beats };
}
const ended = (beats) => beats.find((b) => b.end);
const mapOf = (beats, stage) => beats.filter((b) => b.map?.[0] === stage).map((b) => b.map[1]).pop();

describe("every scenario", () => {
  it.each(SCENARIOS.map((s) => [s.id, s]))("%s has a ticket, objectives, a map and endings", (_, s) => {
    expect(s.ticket.text).toBeTruthy();
    expect(s.objectives.length).toBeGreaterThanOrEqual(4);
    expect(s.map.length).toBeGreaterThanOrEqual(5);
    expect(s.win.title).toBeTruthy();
    expect(typeof s.hint(new Game(s))).toBe("string");
  });
});

describe("shared commands", () => {
  it("suggests the closest command for a typo and stops the && chain", () => {
    const g = new Game(byId("ship"));
    const { text } = play(g, "gti status && cd app");
    expect(text).toContain('did you mean "git"?');
    expect(g.cwd).toBe("~");
  });

  it("only cds into the scenario's repos", () => {
    const g = new Game(byId("ship"));
    expect(play(g, "cd gitops").text).toContain("no such directory");
    play(g, "cd app");
    expect(g.cwd).toBe("~/app");
  });

  it("counts hints", () => {
    const g = new Game(byId("ship"));
    play(g, "hint", "hint");
    expect(g.hints).toBe(2);
  });
});

describe("1 · ship a feature", () => {
  const sc = byId("ship");
  const path = "backend/app.py";

  it("refuses a commit with nothing changed", () => {
    const g = new Game(sc);
    expect(play(g, "cd app", "git add .", 'git commit -m "x"').text).toContain("nothing");
  });

  it("checks the version line like Python would", () => {
    const g = new Game(sc);
    expect(g.save(path, { version: "APP_VERSION" }).errors[0].error).toContain("NameError");
    expect(g.save(path, { version: "None" }).ok).toBe(false);
    expect(g.save(path, { version: "os.getenv('APP_VERSION')" }).ok).toBe(true);
  });

  it("plays to production", () => {
    const g = new Game(sc);
    play(g, "cd app", "edit app.py");
    g.save(path, { version: 'os.environ.get("APP_VERSION", "dev")' });
    expect(play(g, "git diff").text).toContain('+        "version": os.environ.get("APP_VERSION", "dev")');
    const push = play(g, 'git add . && git commit -m "feat: version" && git push');
    expect(mapOf(push.beats, "dev")).toBe("ok");
    expect(play(g, "curl https://dev.eks.nt-nick.link/api/health").text).toContain('"version": "a1b2c3d"');
    play(g, "gh workflow run promote.yml -f app=all");
    const merge = play(g, "gh pr merge 45");
    expect(ended(merge.beats)).toBeTruthy();
    expect(g.done.size).toBe(sc.objectives.length);
  });

  it("does not promote before dev has the change", () => {
    const g = new Game(sc);
    expect(play(g, "gh workflow run promote.yml").text).toContain("ship to dev first");
  });
});

describe("2 · launch day", () => {
  const sc = byId("launch");
  const values = "helm-charts/backend/values-prod.yaml";
  const job = "helm-charts/backend/templates/warmup-job.yaml";

  it("only accepts 8 replicas, with a reason for each wrong value", () => {
    const g = new Game(sc);
    expect(g.save(values, { max: "4" }).errors[0].error).toContain("not more than today");
    expect(g.save(values, { max: "50" }).errors[0].error).toContain("will not fit");
    expect(g.save(values, { max: "6" }).errors[0].error).toContain("ticket says 8");
    expect(g.save(values, { max: "eight" }).errors[0].error).toContain("cannot unmarshal");
    expect(g.save(values, { max: "8" }).ok).toBe(true);
  });

  it("fails the Kyverno check first, then passes once the job has resources", () => {
    const g = new Game(sc);
    play(g, "cd gitops");
    expect(g.view(job).some((l) => l.text.includes("resources"))).toBe(false); // hidden before CI fails
    g.save(values, { max: "8" });
    const first = play(g, 'git add . && git commit -m "launch" && git push');
    expect(first.text).toContain("require-resources");
    expect(mapOf(first.beats, "policy")).toBe("fail");
    expect(play(g, "gh pr merge 46").text).toContain("blocked");

    expect(g.save(job, { cpu: "100m", memReq: "128MB", memLim: "256Mi" }).errors[0].error).toContain("not 128MB");
    expect(g.save(job, { cpu: "100m", memReq: "256Mi", memLim: "128Mi" }).errors[0].error).toContain("≥ requests.memory");
    expect(g.save(job, { cpu: "100m", memReq: "128Mi", memLim: "256Mi" }).ok).toBe(true);

    const second = play(g, 'git add . && git commit -m "fix" && git push');
    expect(mapOf(second.beats, "policy")).toBe("ok");
    play(g, "gh pr merge 46");
    const hpa = play(g, "kubectl get hpa -n prod");
    expect(hpa.text).toMatch(/2\s+8\s+2/);
    expect(ended(hpa.beats)).toBeTruthy();
  });

  it("refuses kubectl scale: changes go through Git", () => {
    expect(play(new Game(sc), "kubectl scale rollout backend-prod --replicas=8").text).toContain("Forbidden");
  });
});

describe("3 · the database is full", () => {
  const sc = byId("storage");
  const tf = "live/04_data/terraform.tfvars";

  it("hides db_name from the editor until the plan has been seen", () => {
    const g = new Game(sc);
    const slots = () => g.view(tf).flatMap((l) => l.slots.map((s) => s.id));
    expect(slots()).toEqual(["storage"]);
    g.save(tf, { storage: "30" });
    play(g, "cd infra", 'git add . && git commit -m "30" && git push');
    expect(slots()).toEqual(["storage", "db"]);
  });

  it("refuses shrinking or the wrong size", () => {
    const g = new Game(sc);
    expect(g.save(tf, { storage: "10" }).errors[0].error).toContain("cannot shrink");
    expect(g.save(tf, { storage: "40" }).errors[0].error).toContain("ticket says 30");
  });

  it("ends the game if a destroy plan is approved", () => {
    const g = new Game(sc);
    g.save(tf, { storage: "30" });
    const push = play(g, "cd infra", 'git add . && git commit -m "30" && git push');
    expect(push.text).toContain("1 to destroy");
    expect(push.text).toContain("# forces replacement");
    play(g, "gh pr merge 52");
    const end = ended(play(g, "approve").beats);
    expect(end.fail).toBe(true);
  });

  it("wins after putting db_name back and getting a safe plan", () => {
    const g = new Game(sc);
    g.save(tf, { storage: "30" });
    play(g, "cd infra", 'git add . && git commit -m "30" && git push');
    g.save(tf, { db: '"app"' });
    expect(play(g, "git diff").text).toContain('+db_name              = "app"');
    const push = play(g, 'git add . && git commit -m "keep name" && git push');
    expect(push.text).toContain("0 to destroy");
    play(g, "gh pr merge 52", "approve");
    const aws = play(g, "aws rds describe-db-instances");
    expect(aws.text).toContain('"AllocatedStorage": 30');
    expect(ended(aws.beats).fail).toBeUndefined();
  });
});

describe("4 · bad release", () => {
  const sc = byId("incident");

  it("starts with an aborted canary", () => {
    expect(sc.intro.some((b) => b.t?.includes("3.2% > 1%"))).toBe(true);
    expect(sc.intro.some((b) => b.map?.[0] === "prod" && b.map[1] === "fail")).toBe(true);
  });

  it("only reverts the bad commit", () => {
    const g = new Game(sc);
    expect(play(g, "cd app", "git revert 7d600d5").text).toContain("bad revision");
  });

  it("plays from the alert to a healthy prod", () => {
    const g = new Game(sc);
    expect(play(g, "kubectl argo rollouts get rollout backend-prod -n prod").text).toContain("Degraded");
    expect(play(g, "kubectl logs backend-prod-5d8f9-x7k2p -n prod").text).toContain("KeyError");
    expect(play(g, "cd app", "git log --oneline").text).toContain("9c1d2e3");
    play(g, "git revert 9c1d2e3", "git push", "gh workflow run promote.yml", "gh pr merge 45");
    const end = play(g, "curl https://eks.nt-nick.link/api/health");
    expect(end.text).toContain("b7e4f10");
    expect(ended(end.beats)).toBeTruthy();
    expect(g.done.size).toBe(sc.objectives.length);
  });
});

describe("Tab completion", () => {
  it("completes commands, repos, files and git subcommands", () => {
    const g = new Game(byId("launch"));
    expect(g.tabComplete("hi").value).toBe("hint ");
    expect(g.tabComplete("cd g").value).toBe("cd gitops ");
    g.run("cd gitops");
    expect(g.tabComplete("edit val").value).toBe("edit values-prod.yaml ");
    expect(g.tabComplete("git st").value).toBe("git status ");
  });

  it("lists the options when the start is shared", () => {
    const r = new Game(byId("ship")).tabComplete("c");
    expect(r.value).toBe("c");
    expect(r.options).toEqual(["cat", "cd", "clear", "curl"]);
  });

  it("leaves unknown input alone", () => {
    expect(new Game(byId("ship")).tabComplete("zzz")).toEqual({ value: "zzz", options: [] });
  });
});

describe("editor hint", () => {
  it("explains the value in words, counts as a hint, and never fills it in", () => {
    const g = new Game(byId("storage"));
    const tf = "live/04_data/terraform.tfvars";
    expect(g.editHints(tf)).toEqual(["storage: the new disk size in GB: the ticket says 30"]);
    expect(g.hints).toBe(1);
    expect(g.files[tf].slots.storage.value).toBe("20");
  });
});
