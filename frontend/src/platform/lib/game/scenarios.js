// The 4 game scenarios. Data + small hooks; the shared rules live in engine.js.
// Files are shortened copies of the real repos. ⟦slot⟧ = a value the player edits.
import { line, map, steps } from "./engine.js";
import { QUANTITY_ERROR, parseCpu, parseMemory } from "./quantity.js";

const DEV = "dev.eks.nt-nick.link";
const PROD = "eks.nt-nick.link";
const STABLE = "7d600d5";

const APP_MAP = [
  ["code", "Code", "✎"], ["git", "Git", "⑂"], ["ci", "CI", "⚙"], ["registry", "ECR", "▣"],
  ["argo", "Argo CD", "⟳"], ["dev", "Dev", "◇"], ["prod", "Prod", "☸"],
];

// Canary in prod (backend values: 1 pod + quick check → 20% → 5-min bake → 50% → 100%)
function canary(sha, w = 600) {
  return [
    map("prod", "run", "canary"),
    line(`▶ Argo CD syncs backend-prod → Rollout starts (stable ${STABLE}, canary ${sha})`, "b", w),
    ...steps([["canary: 1 pod, no traffic · quick analysis passed"], ["traffic 20% → canary"], ["bake 5 min: error rate 0.0% · p95 38 ms · 0 restarts · no alerts"], ["traffic 50% · pause 2 min"], ["traffic 100% · ping-pong swap · old pods leave"]], w),
    map("prod", "ok"),
  ];
}

// ---------- helpers shared by the scenarios ----------
const isMerge = (a) => a[0] === "gh" && a[1] === "pr" && a[2] === "merge";
const isKubectl = (a) => a[0] === "kubectl" || a[0] === "k";
// First hint of a scenario: get into the repo, then open the file
const goEdit = (g, repo, file) => (g.cwd === `~/${repo}` ? `edit ${file}` : `cd ${repo}`);
// beforeCommit: refuse the commit until the ticket's own change is done
const needs = (id, todo) => (g) => (g.done.has(id) ? null : `the ticket first: ${todo}`);

// git push on a PR branch: PR opened (or updated), then the workflow and its first checks
function prPushed(g, { n, title, stage, workflow, text, checks }) {
  const first = !g.flags.pr;
  g.flags.pr = true;
  return [map("git", "ok"), line(first ? `✓ PR #${n} opened: ${title}` : `✓ PR #${n} updated`, "g", 300),
    map(stage, "run", workflow), line(`▶ ${text}`, "b", 400), ...steps(checks)];
}

// gh pr merge: the same two refusals everywhere
function mergeRefusal(g, mergedFlag) {
  if (!g.flags.pr) return [line("no pull request yet: commit and push first", "d")];
  if (g.flags[mergedFlag]) return [line("already merged", "d")];
  return null;
}

// A whole-number slot: the tool's own parse error, then [isWrong(n), message] rules in order
function wholeNumber(parseError, rules) {
  return (v) => {
    if (!/^\d+$/.test(v)) return parseError(v);
    const n = Number(v);
    const hit = rules.find(([isWrong]) => isWrong(n));
    return hit ? (typeof hit[1] === "function" ? hit[1](n) : hit[1]) : null;
  };
}

function appCi(sha, w = 450) {
  return [
    map("git", "ok"), map("ci", "run", "backend.yml"),
    line("▶ backend.yml started", "b", w),
    ...steps([["ruff (lint + security rules)"], ["pytest: 24 passed · coverage 96%"], ["pip-audit: no known CVEs"], ["docker build (arm64)"], ["Trivy: 0 HIGH / CRITICAL"], ["container smoke test"]], w),
    map("ci", "ok"), map("registry", "run"),
    ...steps([[`push ECR myeks/backend:${sha}`], ["cosign sign (keyless, GitHub OIDC)"], ["SBOM attestation"]], w),
    map("registry", "ok"), map("argo", "run"),
    line(`▶ CI commits the dev tag ${sha} to eks-platform-gitops`, "b", w),
    ...steps([["Argo CD: backend-dev Synced · Healthy"], ["Kyverno: signature verified"]], w),
    map("argo", "ok"), map("dev", "ok"),
  ];
}

function promoteCommands(g, a, sha, onLive) {
  const cmd = a.join(" ");
  if (a[0] === "gh" && a[1] === "workflow" && a[2] === "run" && (a[3] || "").startsWith("promote")) {
    if (!g.flags.dev) return [line("nothing to promote yet: ship to dev first", "d")];
    g.flags.promotePr = true;
    return [line("✓ promote.yml started", "g", 300), line(`✓ PR #45 opened: promote backend ${STABLE} → ${sha} to prod`, "g", 500), line("You are the human gate. Merge it: gh pr merge 45", "a")];
  }
  if (isMerge(a)) {
    if (!g.flags.promotePr) return [line("no pull request to merge: gh workflow run promote.yml", "d")];
    if (g.flags.prod) return [line("already merged", "d")];
    g.flags.prod = true;
    return [line("✓ Merged PR #45", "g"), ...g.complete("promote"), ...canary(sha), ...onLive()];
  }
  if (a[0] === "curl" && cmd.includes("/api/health")) {
    const prod = !cmd.includes("dev.");
    const live = prod ? g.flags.prod : g.flags.dev;
    return [line(health(g, live ? sha : STABLE, live), "", 200), ...(!prod && g.flags.dev ? g.complete("verify") : [])];
  }
  return null;
}

function health(g, sha, live) {
  const v = live && g.sc.versionInHealth ? `, "version": "${sha}"` : "";
  return `{"status": "ok", "database": "connected", "pod": "backend-${sha}-x2k9q"${v}}`;
}

// ---------------------------------------------------------------- 1 · ship a feature
const ship = {
  id: "ship",
  role: "Developer",
  title: "Ship a feature",
  minutes: 3,
  icon: "🚀",
  ticket: { id: "TICKET-142", from: "Product", text: "Add the release version to /api/health, so we can see which release answers. Ship it to production today." },
  repos: ["app"],
  sha: "a1b2c3d",
  versionInHealth: true,
  map: APP_MAP,
  commands: ["curl", "gh"],
  help: ["curl https://dev.eks.nt-nick.link/api/health · gh workflow run promote.yml · gh pr merge"],
  objectives: [
    { id: "code", text: "add the version to /api/health" },
    { id: "ci", text: "push: CI tests, scans, signs" },
    { id: "verify", text: "check it in dev" },
    { id: "promote", text: "promote to prod (you are the human gate)" },
    { id: "live", text: "canary passes: 100% of users" },
  ],
  files: {
    "backend/app.py": {
      repo: "app",
      lines: [
        { t: '@app.get("/api/health")' },
        { t: "def health():" },
        { t: "    return jsonify({" },
        { t: '        "status": "ok",' },
        { t: '        "database": db_status,' },
        { t: '        "pod": socket.gethostname(),' },
        { t: '        "version": ⟦version⟧,  # ✎ TICKET-142: the release, from the APP_VERSION env var' },
        { t: "    })" },
      ],
      slots: {
        version: {
          value: "None",
          hint: 'Python that reads the APP_VERSION env var, e.g. os.environ.get("APP_VERSION", "dev")',
          check: (v) => {
            const ok = /^os\.(environ\.get|getenv)\(\s*["']APP_VERSION["']\s*(,\s*["'][^"']*["']\s*)?\)$/.test(v) || /^os\.environ\[\s*["']APP_VERSION["']\s*\]$/.test(v);
            if (ok) return null;
            if (v === "None" || !v) return "still None: the ticket wants the release version";
            if (v.includes("APP_VERSION")) return "NameError: name 'APP_VERSION' is not defined   (read it from the environment: os.environ.get(...))";
            return 'the release is in the APP_VERSION env var: os.environ.get("APP_VERSION", "dev")';
          },
        },
      },
    },
  },
  onSave: (g) => [...g.complete("code"), map("code", "ok")],
  onPush(g) {
    g.flags.dev = true;
    return [...appCi(this.sha), ...g.complete("ci"), line(`✓ dev serves ${this.sha}. Check it: curl https://${DEV}/api/health`, "a", 300)];
  },
  command(g, a) {
    return promoteCommands(g, a, this.sha, () => [...g.complete("live"), { end: true }]);
  },
  hint(g) {
    if (!g.done.has("code")) return goEdit(g, "app", "app.py");
    if (!g.done.has("ci")) return 'git add . && git commit -m "feat: version in /api/health" && git push';
    if (!g.done.has("verify")) return `curl https://${DEV}/api/health`;
    if (!g.flags.promotePr) return "gh workflow run promote.yml";
    return "gh pr merge 45";
  },
  win: {
    title: "Released to production",
    text: "Your change went through lint, tests, CVE scans, signing and an SBOM, then a canary with live checks, and reached 100% of users with 0 errors.",
    real: "Real teams ship exactly like this: GitHub Actions + Argo CD + Argo Rollouts. Nobody runs kubectl apply by hand.",
  },
};

// ---------------------------------------------------------------- 2 · launch day
const W = (t, when) => ({ t, when });
const launch = {
  id: "launch",
  role: "Platform engineer",
  title: "Launch day",
  minutes: 3,
  icon: "📈",
  ticket: { id: "TICKET-201", from: "Marketing", text: "Big launch tomorrow 9:00. Raise the backend's autoscaling limit to 8 pods. Sam already added a cache warm-up job to the branch." },
  repos: ["gitops"],
  sha: "e5f6a7b",
  branch: { gitops: "launch-day" },
  map: [["code", "Code", "✎"], ["git", "PR", "⑂"], ["ci", "Lint", "⚙"], ["policy", "Kyverno", "◆"], ["argo", "Argo CD", "⟳"], ["prod", "Prod", "☸"]],
  commands: ["gh", "kubectl"],
  help: ["gh pr merge · kubectl get hpa -n prod · kubectl get pods -n prod"],
  objectives: [
    { id: "scale", text: "raise maxReplicas to 8" },
    { id: "policy", text: "pass the policy check in CI" },
    { id: "synced", text: "merge: Argo CD syncs prod" },
    { id: "verify", text: "check the autoscaler in prod" },
  ],
  files: {
    "helm-charts/backend/values-prod.yaml": {
      repo: "gitops",
      lines: [
        { t: "autoscaling:" },
        { t: "  enabled: true" },
        { t: "  minReplicas: 2" },
        { t: "  maxReplicas: ⟦max⟧   # ✎ TICKET-201: launch day, allow up to 8 pods" },
        { t: "  targetCPUUtilizationPercentage: 70" },
      ],
      slots: {
        max: {
          value: "4",
          hint: "a whole number: the ticket asks for up to 8 pods",
          check: wholeNumber((v) => `cannot unmarshal "${v}" into int   (a whole number, e.g. 8)`, [
            [(n) => n <= 4, (n) => `${n} is not more than today (4)`],
            [(n) => n > 10, (n) => `${n} pods will not fit: the cluster has 2–3 nodes. The ticket says 8.`],
            [(n) => n !== 8, "the ticket says 8"],
          ]),
        },
      },
    },
    "helm-charts/backend/templates/warmup-job.yaml": {
      repo: "gitops",
      isNew: true,
      lines: [
        { t: "apiVersion: batch/v1" },
        { t: "kind: Job" },
        { t: "metadata:" },
        { t: "  name: backend-warmup" },
        { t: "spec:" },
        { t: "  template:" },
        { t: "    spec:" },
        { t: "      restartPolicy: Never" },
        { t: "      containers:" },
        { t: "        - name: warmup" },
        { t: '          image: "{{ .Values.image.repository }}:{{ .Values.image.tag }}"' },
        { t: '          command: ["python", "warmup.py"]' },
        W("          # ✎ Kyverno: every container must say what it needs", "policyFailed"),
        W("          resources:", "policyFailed"),
        W("            requests:", "policyFailed"),
        W("              cpu: ⟦cpu⟧        # e.g. 100m = 0.1 CPU core", "policyFailed"),
        W("              memory: ⟦memReq⟧  # e.g. 128Mi", "policyFailed"),
        W("            limits:", "policyFailed"),
        W("              memory: ⟦memLim⟧  # at least the request", "policyFailed"),
      ],
      slots: {
        cpu: { value: "", hint: "CPU in millicores: 100m = 0.1 core is enough for a small job", check: (v) => (parseCpu(v) == null ? `cpu: ${QUANTITY_ERROR}   (e.g. 100m or 0.5)` : parseCpu(v) > 2000 ? "more than a whole node: 100m is plenty" : null) },
        memReq: { value: "", hint: "memory with a Kubernetes unit, Mi or Gi (e.g. 128Mi), not MB", check: (v) => memCheck(v) },
        memLim: {
          value: "",
          hint: "the most it may use: at least the request, e.g. 256Mi",
          check: (v, all) => memCheck(v) || (parseMemory(v) < (parseMemory(all.memReq) || 0) ? "limits.memory must be ≥ requests.memory" : null),
        },
      },
    },
  },
  onSave(g, path) {
    if (path.endsWith("values-prod.yaml")) return [...g.complete("scale"), map("code", "ok")];
    return [];
  },
  beforeCommit: needs("scale", "edit values-prod.yaml (maxReplicas)"),
  onPush(g) {
    const job = g.files["helm-charts/backend/templates/warmup-job.yaml"].slots;
    const ok = parseCpu(job.cpu.value) != null && parseMemory(job.memReq.value) != null && parseMemory(job.memLim.value) != null;
    const head = [...prPushed(g, { n: 46, title: "launch day", stage: "ci", workflow: "charts.yml", text: "charts.yml: render every chart × env, then check it",
      checks: [["helm lint --strict"], ["kubeconform: Kubernetes 1.36 schemas"]] }), map("ci", "ok"), map("policy", "run")];
    if (!ok) {
      g.flags.policyFailed = true;
      return [...head,
        line("  ✕ kyverno apply platform/policies", "r", 600),
        line("    require-resources: every container needs CPU and memory requests", "r"),
        line("    Job/backend-warmup · containers[0] \"warmup\" has no resources", "r"),
        map("policy", "fail", "missing resources"),
        line("CI is red: nothing reaches the cluster. Sam's job has no resources: edit warmup-job.yaml", "a", 300)];
    }
    g.flags.green = true;
    return [...head, ...steps([["kyverno apply platform/policies: 6 policies, 0 violations"]], 600), map("policy", "ok"), ...g.complete("policy"),
      line("CI is green. Merge it: gh pr merge 46", "a", 300)];
  },
  command(g, a) {
    const cmd = a.join(" ");
    if (isMerge(a)) {
      const no = mergeRefusal(g, "synced");
      if (no) return no;
      if (!g.flags.green) return [line("✕ merging is blocked: required check \"charts\" is failing", "r")];
      g.flags.synced = true;
      return [line("✓ Merged PR #46", "g"), map("argo", "run"), line("▶ Argo CD sees the new commit", "b", 500),
        ...steps([["HorizontalPodAutoscaler/backend-prod configured (max 8)"], ["Job/backend-warmup created → Completed"], ["backend-prod Synced · Healthy"]], 600),
        map("argo", "ok"), map("prod", "ok"), ...g.complete("synced"), line("Check it: kubectl get hpa -n prod", "a", 300)];
    }
    if (isKubectl(a)) {
      if (cmd.includes("hpa")) {
        const max = g.flags.synced ? 8 : 4;
        return [line("NAME           REFERENCE              TARGETS   MINPODS   MAXPODS   REPLICAS"), line(`backend-prod   Rollout/backend-prod   22%/70%   2         ${max}         2`),
          ...(g.flags.synced ? [...g.complete("verify"), { end: true }] : [line("(still 4: the change is not merged yet)", "d")])];
      }
      if (cmd.includes("pods") || cmd.includes("jobs")) {
        return [line("NAME                          READY   STATUS      AGE"), line("backend-prod-6d4f9-x2k9q      1/1     Running     3h"), line("backend-prod-6d4f9-p7m1z      1/1     Running     3h"),
          ...(g.flags.synced ? [line("backend-warmup-q8x2n          0/1     Completed   40s")] : [])];
      }
      if (cmd.includes("scale") || cmd.includes("edit") || cmd.includes("apply")) {
        return [line('Error from server (Forbidden): you have the "view" role. Changes go through Git.', "r")];
      }
      return [line("try: kubectl get hpa -n prod · kubectl get pods -n prod", "d")];
    }
    return null;
  },
  hint(g) {
    if (!g.done.has("scale")) return goEdit(g, "gitops", "values-prod.yaml");
    if (g.flags.policyFailed && !g.flags.green) {
      const fixed = g.changed("helm-charts/backend/templates/warmup-job.yaml");
      return fixed ? 'git add . && git commit -m "fix: resources for warm-up job" && git push' : "edit warmup-job.yaml";
    }
    if (!g.flags.pr) return 'git add . && git commit -m "launch day: max 8 pods" && git push';
    if (!g.flags.synced) return "gh pr merge 46";
    return "kubectl get hpa -n prod";
  },
  win: {
    title: "Scaled through Git",
    text: "Nobody ran kubectl scale. The policy check stopped a job without limits before it reached the cluster, and Argo CD applied the fix from Git.",
    real: "Real life: more pods also need more nodes. A node autoscaler (Karpenter) adds them; this cluster has a fixed 2–3 nodes for now.",
  },
};
function memCheck(v) {
  if (parseMemory(v) == null) return `memory: ${QUANTITY_ERROR}   (e.g. 128Mi, not 128MB)`;
  if (parseMemory(v) > 4 * 1024 ** 3) return "more than the whole node: 128Mi–256Mi is plenty";
  return null;
}

// ---------------------------------------------------------------- 3 · database storage
const storage = {
  id: "storage",
  role: "Cloud engineer",
  title: "The database is full",
  minutes: 3,
  icon: "🏗️",
  ticket: { id: "TICKET-317", from: "Alerts", text: "RDS disk is 80% full. Raise storage from 20 GB to 30 GB. Alex started the branch yesterday (\"tidy naming\") and is on holiday: finish it." },
  repos: ["infra"],
  sha: "c0ffee1",
  branch: { infra: "rds-storage" },
  map: [["code", "Code", "✎"], ["git", "PR", "⑂"], ["plan", "Plan", "≡"], ["approve", "Approve", "⏸"], ["apply", "Apply", "⚙"], ["aws", "AWS", "☁"]],
  commands: ["gh", "approve", "aws", "terraform"],
  help: ["gh pr merge · approve · aws rds describe-db-instances"],
  objectives: [
    { id: "edit", text: "raise allocated_storage_gb to 30" },
    { id: "plan", text: "get a safe plan: 0 to destroy" },
    { id: "apply", text: "merge and approve the apply" },
    { id: "verify", text: "check the disk in AWS" },
  ],
  files: {
    "live/04_data/terraform.tfvars": {
      repo: "infra",
      lines: [
        { t: 'region               = "eu-west-1"' },
        { t: 'instance_class       = "db.t4g.micro"' },
        { t: 'postgres_version     = "17.9"' },
        { t: "allocated_storage_gb = ⟦storage⟧   # ✎ TICKET-317: the disk is 80% full" },
        { t: "db_name              = ⟦db⟧" },
      ],
      slots: {
        storage: {
          value: "20",
          hint: "the new disk size in GB: the ticket says 30",
          check: wholeNumber((v) => `Invalid value for number: "${v}"`, [
            [(n) => n < 20, "RDS cannot shrink storage: only bigger"],
            [(n) => n === 20, "that is today's size"],
            [(n) => n !== 30, "the ticket says 30"],
          ]),
        },
        db: {
          value: '"app_db"',
          lockedUntil: "planShown",
          hint: 'Alex renamed it. Put back the original name, with quotes: "app"',
          check: (v) => (/^"[a-z_][a-z0-9_]*"$/.test(v) ? null : 'a quoted name, e.g. "app"'),
        },
      },
    },
  },
  log: { infra: ["e41f0aa (HEAD -> rds-storage) tidy naming (alex)", "833925e (origin/main) feat(platform): Kyverno reads our ECR signatures"] },
  onSave(g) {
    return g.files["live/04_data/terraform.tfvars"].slots.storage.value === "30" ? [...g.complete("edit"), map("code", "ok")] : [];
  },
  beforeCommit: needs("edit", "edit terraform.tfvars (allocated_storage_gb)"),
  onPush(g) {
    const db = g.files["live/04_data/terraform.tfvars"].slots.db.value;
    const head = prPushed(g, { n: 52, title: "rds storage 30 GB", stage: "plan", workflow: "terraform-plan.yml", text: "terraform-plan.yml",
      checks: [["terraform fmt · validate"], ["tflint"], ["trivy config: no new findings"]] });
    g.flags.planShown = true;
    const plan = [line("  # aws_db_instance.prod", "b", 700)];
    if (db !== '"app"') {
      g.flags.destroy = true;
      plan[0] = line("  # aws_db_instance.prod must be replaced", "r", 700);
      plan.push(line("-/+ resource \"aws_db_instance\" \"prod\" {", "r"), line("      ~ allocated_storage = 20 -> 30"), line(`      ~ db_name           = "app" -> ${db} # forces replacement`, "r"), line("    }"),
        line("Plan: 1 to add, 0 to change, 1 to destroy.", "r"), map("plan", "fail", "1 to destroy"));
      return [...head, ...plan, line("The plan is on the PR. Read it before you merge.", "a", 300)];
    }
    g.flags.destroy = false;
    plan.push(line('  ~ resource "aws_db_instance" "prod" {'), line("      ~ allocated_storage = 20 -> 30"), line("    }"), line("Plan: 0 to add, 1 to change, 0 to destroy.", "g"), map("plan", "ok"));
    return [...head, ...plan, ...g.complete("plan"), line("Safe: an in-place change. Merge it: gh pr merge 52", "a", 300)];
  },
  command(g, a) {
    const fail = () => [map("aws", "fail", "database replaced"), line("💥 terraform apply: destroying aws_db_instance.prod …", "r", 600), { end: true, fail: true }];
    if (a[0] === "terraform") return [line("Here Terraform runs in CI, never on a laptop: push, and the plan appears on the PR.", "a")];
    if (isMerge(a)) {
      const no = mergeRefusal(g, "merged");
      if (no) return no;
      g.flags.merged = true;
      g.flags.mergedDestroy = g.flags.destroy;
      return [line("✓ Merged PR #52", "g"), map("approve", "run", "waiting"), line("⏸ terraform-apply.yml waits for review (environment \"infra\"): approve", "a", 500)];
    }
    if (a[0] === "approve") {
      if (!g.flags.merged) return [line("nothing is waiting for approval: merge the PR first", "d")];
      if (g.flags.applied) return [line("already applied", "d")];
      if (g.flags.mergedDestroy) return [map("approve", "ok"), ...fail()];
      g.flags.applied = true;
      return [map("approve", "ok"), map("apply", "run"), line("▶ terraform apply (OIDC role, no stored keys)", "b", 400),
        ...steps([["aws_db_instance.prod: Modifying… allocated_storage 20 → 30"], ["Apply complete! 0 added, 1 changed, 0 destroyed."]], 800),
        map("apply", "ok"), map("aws", "ok"), ...g.complete("apply"), line("Check it: aws rds describe-db-instances", "a", 300)];
    }
    if (a[0] === "aws") {
      const gb = g.flags.applied ? 30 : 20;
      return [line(`"DBInstanceIdentifier": "myeks-prod", "AllocatedStorage": ${gb}, "DBName": "app"`), ...(g.flags.applied ? [...g.complete("verify"), { end: true }] : [])];
    }
    return null;
  },
  hint(g) {
    if (!g.done.has("edit")) return goEdit(g, "infra", "terraform.tfvars");
    if (!g.flags.pr) return 'git add . && git commit -m "rds: 30 GB" && git push';
    if (g.flags.destroy && !g.flags.merged) {
      return g.changed("live/04_data/terraform.tfvars") ? 'git add . && git commit -m "keep db_name" && git push' : "the plan says forces replacement: look at db_name (git log, then edit terraform.tfvars)";
    }
    if (!g.flags.merged) return "gh pr merge 52";
    if (!g.flags.applied) return "approve";
    return "aws rds describe-db-instances";
  },
  win: {
    title: "Infra updated safely",
    text: "You caught \"1 to destroy\" in the plan before anyone approved it. The disk grew in place, with no downtime.",
    real: "This trap is real: changing db_name forces a new database in the AWS provider. The plan always says which line does it.",
  },
  lose: {
    title: "You replaced the prod database",
    text: "The plan said \"1 to destroy\" and \"# forces replacement\". In real life deletion protection or the final snapshot might save the data, but users would see an outage.",
    real: "Read every plan before you approve it, especially anything that says destroy.",
  },
};

// ---------------------------------------------------------------- 4 · bad release, on call
const BAD = "9c1d2e3";
const incident = {
  id: "incident",
  role: "SRE on call",
  title: "Bad release",
  minutes: 3,
  icon: "🛡️",
  ticket: { id: "PAGE", from: "On-call rota", text: "You're on call. Sam just promoted a release to prod. Watch it, and fix it if it goes wrong." },
  repos: ["app"],
  sha: "b7e4f10",
  map: APP_MAP,
  commands: ["kubectl", "k", "curl", "gh"],
  help: ["kubectl argo rollouts get rollout backend-prod -n prod · kubectl logs <pod> -n prod", "git log --oneline · git revert <sha> · gh workflow run promote.yml · gh pr merge"],
  objectives: [
    { id: "investigate", text: "look at the rollout" },
    { id: "cause", text: "find the error in the canary's logs" },
    { id: "revert", text: "revert the bad commit and push" },
    { id: "promote", text: "promote the fix to prod" },
    { id: "verify", text: "check prod is healthy" },
  ],
  files: {},
  intro: [
    map("prod", "run", "canary"),
    line(`▶ Argo CD syncs backend-prod → Rollout starts (stable ${STABLE}, canary ${BAD})`, "b", 700),
    ...steps([["canary: 1 pod, no traffic · quick analysis passed"], ["traffic 20% → canary"]], 800),
    line("  … bake: error rate 0.4%", "a", 1200),
    line("  ✕ bake: error rate 3.2% > 1% (failureLimit 0)", "r", 1200),
    line("  ↩ Rollout aborted: 100% of traffic back to stable", "r", 600),
    map("prod", "fail", "aborted"),
    line("🚨 alert RolloutAborted · backend-prod", "r", 500),
    line("Users are safe on the stable version. Now find out why: kubectl argo rollouts get rollout backend-prod -n prod", "a", 400),
  ],
  log: { app: [`${BAD} feat: greeting in /api/health (sam)`, `${STABLE} Merge pull request #23 from Ntnick-22/feat/live-platform-data`, "3caf511 ci(sonar): measure platform_stats coverage too"] },
  onPush(g) {
    g.flags.dev = true;
    return [...appCi(this.sha), line(`✓ dev serves ${this.sha} (the revert). Now promote it: gh workflow run promote.yml`, "a", 300)];
  },
  command(g, a) {
    const cmd = a.join(" ");
    if (isKubectl(a) && cmd.includes("rollouts")) {
      return [line("Name:            backend-prod"), line("Status:          ✖ Degraded", "r"), line("Message:         RolloutAborted: metric \"error-rate\" assessed Failed", "r"),
        line(`Images:          …/backend:${STABLE} (stable)`), line(`revision:2       …/backend:${BAD}  · canary pod backend-prod-5d8f9-x7k2p  ScaledDown`), ...g.complete("investigate"),
        line("Look at the canary pod's logs: kubectl logs backend-prod-5d8f9-x7k2p -n prod", "a", 300)];
    }
    if (isKubectl(a) && a[1] === "logs") {
      if (!cmd.includes("x7k2p")) return [line("which pod? the canary: backend-prod-5d8f9-x7k2p", "d")];
      return [line('GET /api/health 500', "r"), line("Traceback (most recent call last):", "r"), line('  File "/app/app.py", line 152, in health', "r"),
        line('    "greeting": GREETINGS[request.args["lang"]],', "r"), line("KeyError: 'lang'", "r"), ...g.complete("cause"),
        line(`Sam's commit breaks /api/health. Under pressure you revert, you don't hotfix: cd app, git log --oneline`, "a", 300)];
    }
    if (a[0] === "git" && a[1] === "revert") {
      if (g.cwd !== "~/app") return [line("fatal: not a git repository. cd app first.", "r")];
      if (a[2] !== BAD) return [line(`fatal: bad revision '${a[2] || ""}'   (the bad commit is in git log --oneline)`, "r")];
      if (g.commit || g.flags.reverted) return [line("already reverted", "d")];
      g.flags.reverted = true;
      g.commit = `Revert "feat: greeting in /api/health"`;
      return [line(`[main ${this.sha}] Revert "feat: greeting in /api/health"`), line(" 1 file changed, 1 deletion(-)", "d"), ...g.complete("revert"), line("Now: git push", "a")];
    }
    if (isKubectl(a)) return [line("try: kubectl argo rollouts get rollout backend-prod -n prod · kubectl logs <pod> -n prod", "d")];
    if (a[0] === "curl" && cmd.includes("/api/health")) {
      if (cmd.includes("dev.")) return [line(health(g, g.flags.dev ? this.sha : BAD, true), "", 200)];
      if (!g.flags.prod) return [line(health(g, STABLE, true), "", 200), line("(the old stable is answering: ship the fix)", "d")];
      return [line(health(g, this.sha, true), "", 200), ...g.complete("verify"), { end: true }];
    }
    return promoteCommands(g, a, this.sha, () => [line(`✓ prod serves ${this.sha}. Check it: curl https://${PROD}/api/health`, "a", 300)]);
  },
  hint(g) {
    if (!g.done.has("investigate")) return "kubectl argo rollouts get rollout backend-prod -n prod";
    if (!g.done.has("cause")) return "kubectl logs backend-prod-5d8f9-x7k2p -n prod";
    if (!g.flags.reverted) return g.cwd === "~/app" ? `git log --oneline, then: git revert ${BAD}` : "cd app";
    if (!g.flags.dev) return "git push";
    if (!g.flags.promotePr) return "gh workflow run promote.yml";
    if (!g.flags.prod) return "gh pr merge 45";
    return `curl https://${PROD}/api/health`;
  },
  win: {
    title: "Incident resolved",
    text: "About 1 minute at 20% of traffic, then 0%: the canary analysis rolled back before you even logged in. You fixed it through Git with a revert.",
    real: "Real on-call: automated rollback first, then a revert through the normal pipeline. The fix gets the same tests, scans and canary as any release.",
  },
};

export const SCENARIOS = [ship, launch, storage, incident];
export const byId = (id) => SCENARIOS.find((s) => s.id === id);
