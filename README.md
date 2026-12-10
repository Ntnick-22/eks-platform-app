# EKS Platform: a small app, run the way production platforms run

A personal learning project: a deliberately simple web app (plain JavaScript + Flask + PostgreSQL) deployed
on **Amazon EKS** with the practices real platform teams use: infrastructure as code, GitOps,
progressive delivery, policy enforcement, observability and a signed software supply chain.

The app is the excuse; **the platform around it is the project.** Every decision is written down
as an Architecture Decision Record (20 so far), and the whole AWS stack is **built from code every
morning and destroyed every night** to keep the cost of a real EKS cluster affordable.

> The cluster is down most of the time (nightly teardown at 22:00 UTC), so there is no permanent
> public URL. Everything below can be rebuilt from the three repositories in ~30 minutes.

## The three repositories

| Repository | What it holds | Visibility |
|---|---|---|
| **eks-platform-app** (this one) | Application code, its tests and the CI/CD pipeline that builds, scans, signs and ships the images | public |
| **eks-platform-infra** | Terraform: account baseline, network, EKS, platform add-ons, RDS, in ordered layers | public |
| **eks-platform-gitops** | What runs in the cluster: Helm charts, Argo CD applications, Kyverno policies, dashboards | private |

Code, infrastructure and deployed state are separate, as in most platform teams: an app change
never needs cluster credentials, and the cluster only ever runs what is committed to gitops.

## How a change reaches the cluster

```mermaid
flowchart LR
    PR[Pull request] --> CI["CI: lint, tests,<br/>audit, Sonar gate"]
    CI -->|merge to main| IMG["Build arm64 image<br/>Trivy scan<br/>smoke test"]
    IMG --> ECR[("Amazon ECR<br/>immutable tags")]
    IMG --> SIGN["cosign keyless signature<br/>+ signed SBOM"]
    SIGN --> ECR
    IMG -->|commit new tag| GITOPS[eks-platform-gitops]
    GITOPS -->|Argo CD sync| EKS["EKS: dev / prod"]
    ECR --> KYV{"Kyverno:<br/>signed by our CI?"}
    KYV --> EKS
```

1. **Pull request:** every check runs; nothing is built or deployed from a branch.
2. **Merge to `main`:** the image is built once for arm64, scanned, started with Kubernetes'
   security flags, pushed to ECR, **signed**, and its new tag is committed to the gitops repo.
3. **Argo CD** notices the commit and deploys it to `dev`. Promotion to `prod` is a reviewed
   commit too: the backend is released as a **canary**, the frontend as a **blue-green** switch
   (in `dev`; `prod` still uses a rolling update).

## The application

| Part | Stack |
|---|---|
| Frontend | The platform console: Vite + plain JavaScript modules (no framework), served by `nginx-unprivileged` (non-root, read-only filesystem) |
| Backend | Python 3.12, Flask + gunicorn, Prometheus metrics, health and readiness endpoints |
| Database | PostgreSQL 17 everywhere: a container locally and in CI, an in-cluster instance for `dev`, **Amazon RDS** for `prod` |

## CI/CD pipeline (this repository)

All workflows are in `.github/workflows/`, split by trigger and permission.

**Every pull request**
- Backend: `hadolint`, **ruff** (lint, format, security rules), **pip-audit**, **pytest against a
  real PostgreSQL** with a 90% coverage gate.
- Frontend: `hadolint`, eslint, `npm audit`, **Vitest** tests of the page's logic (terminal parsing, live-data texts).
- **SonarQube Cloud** quality gate (new code: no bugs or vulnerabilities, ≥ 80% coverage).
- **Gitleaks** secret scan of the whole repository.

**Merge to `main` additionally**
- Build the image natively on an **arm64 runner** (the cluster runs Graviton nodes).
- **Trivy** image scan: fails on fixable HIGH/CRITICAL vulnerabilities.
- **Container smoke test** with the flags Kubernetes will use: non-root user, read-only root
  filesystem, no Linux capabilities, no privilege escalation.
- Push to ECR (immutable tags = the short commit SHA), **sign**, attest the SBOM, verify both.
- Commit the new image tag to the gitops repository (`deploy-dev`).

## Software supply chain

Each link of "who built what runs in the cluster" is pinned or verified:

| Risk | Control |
|---|---|
| A compromised GitHub Action | every action pinned to a **full commit SHA**, never a movable tag |
| A swapped tool image | Trivy, hadolint and Postgres images pinned by **version and digest** |
| A tampered Python package | **hash-locked** requirements (`pip-compile --generate-hashes`), installed with `--require-hashes --only-binary :all:` (no install scripts) |
| A malicious npm install script | `npm ci --ignore-scripts` against a committed lockfile |
| Long-lived cloud keys | **none**: GitHub OIDC for CI, EKS Pod Identity for add-ons |
| An image pushed to ECR outside CI | **cosign keyless signing** (Sigstore): the certificate names the exact workflow; **Kyverno** verifies it before a pod starts |
| Not knowing what is inside an image | a **CycloneDX SBOM** (~100 packages for the backend), attached as a signed attestation |

Keyless means there is no signing key to store or leak: the workflow's GitHub identity is
exchanged for a 10-minute certificate, and every signature is recorded in the public Rekor
transparency log. Kyverno accepts the backend image only if `backend.yml` on `main` signed it,
and the frontend image only if `frontend.yml` did.

## The platform (eks-platform-infra + eks-platform-gitops)

**AWS, with Terraform in ordered layers**
- `00_bootstrap` (persistent): state bucket, ECR, GitHub OIDC roles with a permissions boundary,
  DNS zone and certificate, budget alarm, alerting topic.
- `01_network`: VPC over 2 AZs, a **NAT instance** (fck-nat, ~$3/month instead of a NAT
  gateway), an S3 gateway endpoint, data subnets with no internet route.
- `02_eks`: EKS with a managed node group of **2 Graviton Spot nodes** of mixed instance types.
- `03_platform`: AWS Load Balancer Controller, ExternalDNS, External Secrets, Argo CD, and one
  Pod Identity role per add-on.
- `04_data`: RDS PostgreSQL 17, its password generated write-only (never in Terraform state).
- Layers share values through an **SSM Parameter Store contract**, not remote-state reads.
- CI: `terraform plan` on every PR, **tflint** and **trivy config** with a reviewed risk register;
  apply needs a manual approval.

**In the cluster (GitOps with Argo CD)**
- App-of-apps plus an **ApplicationSet** generating `dev` and `prod` from one chart.
- **Argo Rollouts**: backend **canary** with no human in the loop: a dark canary on synthetic load,
  then 20% of users for a 5-minute bake (error rate, p95 latency, pod restarts and firing alerts
  checked every 30 s), 50%, 100%. Any failed check rolls back automatically; a check without
  data pauses the release for a human. Frontend **blue-green** (on in `dev`): all new pods start
  at 0% traffic and are checked (page, client route and the exact JS file that page asks for),
  then the ALB moves 100% in one switch, so a page and its assets always come from the same
  version.
- **Kyverno** policies: images only from our ECR, no `latest` tag, non-root, resource requests,
  and **signed images with an SBOM**. Checked offline in CI against every rendered chart,
  including a negative test.
- Pods run **non-root**, with a read-only root filesystem and no Linux capabilities (also
  enforced by Kyverno). **NetworkPolicies** per workload allow only the traffic each one needs,
  in and out: the backend accepts the ALB, Prometheus and its smoke test, and reaches only DNS
  and PostgreSQL.
- **External Secrets Operator**: secrets from AWS Secrets Manager / Parameter Store, never in git.
- **Observability**: kube-prometheus-stack (Prometheus, Alertmanager → SNS → email, Grafana),
  **Loki** with chunks in S3 so logs survive the nightly teardown, **Grafana Alloy** for logs,
  dashboards as code.
- One shared ALB, HTTPS only, ExternalDNS records; Argo CD and Grafana log in with GitHub.

## Cost engineering

A real EKS cluster costs money every hour, so the design starts from cost:
- **Destroyed every night** (scheduled at 22:00 UTC) and rebuilt from code on demand.
- **Production data survives:** the teardown drains the apps, takes a dated RDS snapshot, and the
  next bring-up restores the newest one. Backup and restore are exercised every day.
- Spot Graviton nodes, a NAT instance instead of a NAT gateway, one ALB for every host,
  paid resources in a single AZ, and an AWS Budget alarm.

## Run it locally

Requirements: Docker. Backend and database:

```sh
cd backend
cat > .env <<'EOF'
FLASK_ENV=development
DB_PORT=5432
POSTGRES_DB=app
POSTGRES_USER=app
POSTGRES_PASSWORD=change-me-locally
BACKEND_PORT=8000
EOF
docker compose up --build
curl http://localhost:8000/api/health
```

Frontend (Node 22): `cd frontend && npm ci --ignore-scripts && npm run dev`.
Tests: `pytest` in `backend/` (needs a PostgreSQL, see `tests/conftest.py`) and `npm test` in
`frontend/`.

## Status and roadmap

**Done:** everything described above.

**Next**
- Frontend **blue-green in `prod`**: the switch from the rolling update keeps the old ALB
  target group for one more commit (in `dev` it was deleted at once and gave ~7 s of
  intermittent 503s while the ALB nodes picked up the new rule).
- Kyverno signature policy from **Audit to Enforce**: after confirming ECR keeps signatures past
  its 7-day untagged-image cleanup and promoting signed images to `prod`, then pin pods to the
  verified digest.
- **Renovate** for automatic update pull requests of every pinned SHA, digest and version.
- Database hardening: a least-privilege application user instead of the RDS master user, TLS
  with certificate verification (`verify-full`), and versioned schema migrations.

**Planned in the ADRs, not built yet:** Vault with dynamic database credentials, Cognito in front
of the admin tools, Karpenter, k6 load tests, Falco runtime detection.

## What I would change for a real production system

This is a lab with a lab budget. In production I would add:
- **RDS Multi-AZ**, deletion protection and 7–35 days of point-in-time recovery, instead of a
  single-AZ instance rebuilt daily.
- **On-demand capacity** next to Spot, and nodes spread over at least two AZs.
- **Authentication on the API** (today anyone who can reach it can add or delete users).
- Connection pooling (or RDS Proxy) and Performance Insights.
- The frontend's static files on **S3 + CloudFront**, keeping old asset versions, instead of
  nginx pods.
- Long-lived environments, not daily rebuilds; the rebuild discipline stays useful for disaster
  recovery drills.
