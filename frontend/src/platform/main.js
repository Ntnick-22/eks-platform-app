// The platform console: scenarios on the live map, the sandbox game, live data. Started from index.html.
import "../styles.css";
import { ciStatus, commitTitle } from "./lib/github.js";
import { envFor, liveView } from "./lib/live.js";
import { splitAnd, suggest, tokenize } from "./lib/shell.js";
import { mountGame } from "./game/ui.js";
import { MESSAGE_MAX, ago, loadWall, messageBody, sendMessage } from "./lib/visitors.js";

const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const BLUE = '#2bb3ff', GREEN = '#2fd37a', AMBER = '#ffb020', RED = '#ff5a5f';
const BASE = 1.8;
let speed = 1, paused = false, gen = 0, userPaused = false, current = 'app', mode = 'demo';

/* ---------- state of the fake platform ---------- */
const DEFAULT = { devTag: '12a191c', prodTag: '12a191c', feDev: 'f5833cf', feProd: 'f5833cf', devReplicas: 1, busy: false, waiting: null, rolling: null, spot: 3 };
let ST = { ...DEFAULT };
let REL = { sha: '9f3e2aa', msg: 'feat: new header' };
const short = (m, n = 24) => (m.length > n ? m.slice(0, n - 1) + '…' : m);

/* ---------- timing: pause / speed / restart aware ---------- */
// Thrown when a running animation is cancelled (new scenario, restart): callers stop quietly.
class Restart extends Error {
  constructor() { super('animation restarted'); this.name = 'Restart'; }
}
// Start an async job without waiting for it; a failure is logged, never silently lost.
const bg = (promise) => promise.catch((e) => console.error(e));

async function sleep(ms) {
  const my = gen; let left = ms * BASE;
  while (left > 0) { if (my !== gen) throw new Restart(); await new Promise((r) => setTimeout(r, 40)); if (!paused) left -= 40 * speed; }
  if (my !== gen) throw new Restart();
}
function travel(pathId, label, color, ms, reverse = false) {
  ms *= BASE;
  const my = gen, path = $(pathId), len = path.getTotalLength();
  const lay = path.closest('#lower') ? $('tokensLower') : $('tokens');
  const cls = color === RED ? 'badw' : 'hot'; path.classList.add(cls);
  const g = document.createElementNS(NS, 'g'), w = label.length * 7.2 + 20;
  g.innerHTML = `<rect x="${-w / 2}" y="-13" width="${w}" height="26" rx="13" fill="#0b1426" stroke="${color}" stroke-width="1.5"/>
    <circle cx="${-w / 2 + 11}" cy="0" r="3.8" fill="${color}"/><text x="${-w / 2 + 20}" y="4" style="fill:${color};font:11.5px var(--mono)"></text>`;
  g.querySelector('text').textContent = label; // visitor text: never as HTML
  lay.appendChild(g);
  return new Promise((res, rej) => {
    let t = 0, last = performance.now();
    function frame(now) {
      if (my !== gen) { g.remove(); path.classList.remove(cls); return rej(new Restart()); }
      if (!paused) t += (now - last) * speed; last = now;
      const k = Math.min(1, t / ms), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const p = path.getPointAtLength((reverse ? 1 - e : e) * len); g.setAttribute('transform', `translate(${p.x} ${p.y})`);
      if (k < 1) requestAnimationFrame(frame); else { setTimeout(() => { g.remove(); path.classList.remove(cls); }, 300); res(); }
    }
    requestAnimationFrame(frame);
  });
}

/* ---------- visual helpers ---------- */
const hot = (...ids) => { document.querySelectorAll('#flow .node.hot').forEach((n) => n.classList.remove('hot')); ids.forEach((i) => $(i).classList.add('hot')); };
const mark = (id, c) => { $(id).classList.remove('done', 'bad'); if (c) $(id).classList.add(c); };
const fill = (id, c) => $(id).setAttribute('fill', c);
const op = (id, v) => $(id).setAttribute('opacity', v);
const badge = (id, on) => $(id).classList.toggle('show', on);
const txt = (id, t) => { $(id).textContent = t; };
const asleep = (on) => ['clusterContent', 'albNode', 'userTraffic', 'zone'].forEach((i) => $(i).classList.toggle('asleep', on));
function weight(w, failed) {
  $('wC').setAttribute('width', 264 * w / 100); txt('wTxt', `stable ${100 - w}% · canary ${w}%`);
  ['p-b1', 'p-b2', 'p-b3', 'p-b4'].forEach((p, i) => fill(p, i < Math.round(4 * w / 100) ? (failed ? RED : GREEN) : BLUE));
}
const CHIPS = {
  app: [['test', 'lint·unit', [['python', '#4b8bd0'], ['vitest', '#00FF74']]], ['scan', 'CVE·SAST', [['trivy', '#7f8cff'], ['sonarqubecloud', '#4E9BCD']]],
    ['build', 'image', [['docker', '#2496ED']]], ['sign', 'cosign', [['cosign', '#e8eef8']]], ['SBOM', 'attest', [['box', '#9fb3d1']]]],
  infra: [['fmt', 'validate', [['terraform', '#9b6fe0']]], ['lint', 'tflint·trivy', [['terraform', '#9b6fe0'], ['trivy', '#7f8cff']]],
    ['plan', 'PR comment', [['terraform', '#9b6fe0']]], ['approve', 'env: infra', [['user', '#e8eef8']]], ['apply', 'layers', [['terraform', '#9b6fe0']]]],
  gitops: [['helm', 'lint', [['helm', '#9fb3ff']]], ['render', 'template', [['helm', '#9fb3ff']]], ['policy', 'kyverno', [['kyverno', '#2bb3ff']]],
    ['rollout', 'lint', [['argo', '#EF7B4D']]], ['merge', 'allowed?', [['github', '#e8eef8']]]],
};
const CI_INFO = { app: ['app CI · SHA-pinned', 'workflows: backend.yml · frontend.yml'], infra: ['terraform · OIDC role', 'workflows: terraform-plan.yml · terraform-apply.yml'], gitops: ['gitops CI', 'workflow: charts.yml (render, policies, lint)'] };
function chips(kind) {
  $('chips').innerHTML = CHIPS[kind].map(([a, b, icons], i) => {
    const x = 488 + i * 84, n = icons.length;
    const ic = icons.map(([k, c], j) => `<use href="#i-${k}" x="${x + (n === 1 ? 24 : 8 + j * 30)}" y="118" width="${n === 1 ? 26 : 22}" height="${n === 1 ? 26 : 22}" fill="${c}"/>`).join('');
    return `<g class="chip" id="ch${i}"><rect x="${x}" y="104" width="74" height="112" rx="9"/>${ic}<text x="${x + 10}" y="174">${a}</text><text x="${x + 10}" y="193" style="font-size:9.5px">${b}</text></g>`;
  }).join('');
  txt('ciMode', CI_INFO[kind][0]); txt('ciFoot', CI_INFO[kind][1]);
}
const chip = (i, s) => { const c = $('ch' + i); c.classList.remove('run', 'ok', 'bad'); if (s) c.classList.add(s); };
const LAYERS = ['01 network', '02 eks', '03 platform', '04 data'];
$('layers').innerHTML = LAYERS.map((l, i) => `<g class="layer on" id="L${i}"><rect x="${780 + i * 98}" y="292" width="90" height="24" rx="6"/><text x="${790 + i * 98}" y="308">${l}</text></g>`).join('');
const layer = (i, s) => { $('L' + i).setAttribute('class', 'layer ' + s); };

/* ---------- caption, command log, events, stack ---------- */
const TOOLS = {
  git: ['Git', 'F05032'], github: ['GitHub', 'e8eef8'], githubactions: ['Actions', '2088FF'], python: ['pytest', '4b8bd0'],
  vitest: ['Vitest', '00FF74'], trivy: ['Trivy', '7f8cff'], sonarqubecloud: ['SonarQube', '4E9BCD'], docker: ['Docker', '2496ED'],
  cosign: ['cosign', 'e8eef8'], amazonwebservices: ['AWS', 'FF9900'], helm: ['Helm', '9fb3ff'], argo: ['Argo', 'EF7B4D'],
  kyverno: ['Kyverno', '2bb3ff'], prometheus: ['Prometheus', 'E6522C'], grafana: ['Grafana', 'F46800'], kubernetes: ['Kubernetes', '326CE5'],
  amazoneks: ['EKS', 'FF9900'], user: ['you', 'e8eef8'], amazonrds: ['RDS', '6b8cff'], terraform: ['Terraform', '9b6fe0'], loki: ['Loki', 'f2d45c'],
  amazons3: ['S3', '6fbf3f'], bell: ['Alertmanager', 'e8eef8'], clock: ['schedule', 'e8eef8'],
};
const ico = (k, size = 15) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="#${TOOLS[k][1]}"><use href="#i-${k}"/></svg>`;

let t0 = performance.now();
function caption(n, total, title, desc, tools, label) {
  txt('capN', total ? `STEP ${String(n).padStart(2, '0')} / ${String(total).padStart(2, '0')}` : (mode === 'sandbox' ? 'SANDBOX' : 'SCENARIO'));
  txt('capT', title); txt('capD', desc); txt('capLabel', label || (mode === 'sandbox' ? 'YOUR COMMAND' : 'DEMO'));
  $('capTools').innerHTML = tools.map((k) => `<span class="tool">${ico(k)}${TOOLS[k][0]}</span>`).join('');
  [...$('tl').children].forEach((el, i) => { el.className = i < n - 1 ? 'ok' : i === n - 1 ? 'run' : ''; });
  document.querySelectorAll('.tech').forEach((t) => t.classList.toggle('active', tools.includes(t.dataset.k)));
}
function ev(msg, cls = '') {
  const s = Math.floor((performance.now() - t0) / 1000), d = document.createElement('div'); d.className = 'ev';
  const ts = document.createElement('span'); ts.textContent = `+${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  const b = document.createElement('b'); b.className = cls; b.style.fontWeight = 400; b.textContent = msg;
  d.append(ts, b); $('termEv').append(d); while ($('termEv').children.length > 14) $('termEv').firstChild.remove();
  if (mode === 'sandbox') out('  ↳ ' + msg, { g: 'g', a: 'a', r: 'r', b: 'b' }[cls] || 'd');
}
async function term(lines) {
  const el = $('termCmd'); let cont = false;
  for (const raw of lines) {
    const typed = raw.startsWith('$ ') || cont; cont = typed && raw.endsWith('\\');
    const d = document.createElement('div'); el.append(d);
    while (el.children.length > 16) el.firstChild.remove();
    if (raw.startsWith('##')) { d.className = 'step'; d.textContent = raw.slice(3); continue; }
    if (!typed) {
      d.className = raw.startsWith('✓') ? 'ok' : raw.startsWith('✕') || raw.startsWith('Error') ? 'bad' : raw.startsWith('#') ? 'note' : 'out';
      d.textContent = raw; await sleep(90); continue;
    }
    d.className = 'cmd';
    const body = raw.startsWith('$ ') ? raw.slice(2) : raw;
    if (raw.startsWith('$ ')) { const b = document.createElement('b'); b.textContent = '$ '; d.append(b); }
    const span = document.createElement('span'); d.append(span);
    for (let i = 0; i < body.length; i += 2) { span.textContent = body.slice(0, i + 2); await sleep(8); }
  }
}
function toast(title, desc, bad) { txt('toastT', title); txt('toastD', desc); $('toast').classList.toggle('badt', !!bad); $('toast').classList.add('show'); setTimeout(() => $('toast').classList.remove('show'), 5200); }

/* ---------- reset the map to the current state ---------- */
function reset(kind) {
  document.querySelectorAll('#flow .node').forEach((n) => n.classList.remove('hot', 'done', 'bad'));
  chips(kind);
  ['d-f1', 'd-b1', 'p-f1', 'p-f2'].forEach((p) => { fill(p, BLUE); op(p, 1); });
  ['p-b1', 'p-b2', 'p-b3', 'p-b4'].forEach((p) => op(p, 1));
  op('d-f2', 0); op('d-b2', ST.devReplicas > 1 ? 1 : 0); fill('d-b2', BLUE); weight(0);
  ['kyDev', 'kyDeny', 'chkDev', 'kyProd'].forEach((b) => badge(b, false));
  LAYERS.forEach((_, i) => layer(i, 'on')); asleep(false); $('moon').classList.remove('show');
  txt('ecrTag', ':' + ST.devTag); txt('gDev', 'dev:  tag ' + ST.devTag); txt('gProd', 'prod: tag ' + ST.prodTag);
  txt('argoState', '14 apps · synced'); txt('promoteTxt', '▶ promote.yml'); txt('rdsTxt', 'PostgreSQL 17'); txt('amTxt', '0 alerts');
  $('nsDevBox').classList.remove('hot'); $('nsProdBox').classList.remove('hot');
  $('cursor').setAttribute('opacity', 0); $('tokens').innerHTML = ''; $('tokensLower').innerHTML = '';
  $('termCmd').innerHTML = '';
}
async function clickPromote() {
  const c = $('cursor'); c.setAttribute('opacity', 1);
  for (let i = 0; i <= 24; i++) { c.setAttribute('transform', `translate(${900 - i * 3.9} ${760 - i * 8.9})`); await sleep(40); }
  const r = $('ripple'); r.classList.remove('go'); void r.getBBox(); r.classList.add('go');
  txt('promoteTxt', '✓ promoting…'); await sleep(900); c.setAttribute('opacity', 0);
}

/* =================== scenarios (steps are built from REL / ST when they run) =================== */
const S = {};
S.app = { key: '1', name: 'App release', cmd: 'app-release', sub: 'code → CI → dev → human → prod', steps: () => [
  ['You push a change', 'A small PR touches the app. Merging to main starts everything else.', ['git', 'github'],
    ['## 01 · push', `$ git commit -m "${REL.msg}" && git push`, '✓ main updated · CI triggered'],
    async () => { hot('n-dev', 'n-app'); ev(`pushed "${REL.msg}" (app repo)`, 'b'); await travel('p1a', `${short(REL.msg)} ${REL.sha}`, BLUE, 1500); mark('n-dev', 'done'); }],
  ['CI: test and scan', 'GitHub Actions gets short-lived AWS credentials through OIDC. Lint, tests against a real Postgres, Trivy for CVEs, SonarQube for code quality.', ['githubactions', 'python', 'vitest', 'trivy', 'sonarqubecloud'],
    ['## 02 · test + scan', '$ gh run watch', '✓ test   ruff · pytest (24 passed) · vitest', '✓ scan   trivy: 0 HIGH/CRITICAL · sonar gate passed'],
    async () => { hot('n-ci'); await travel('p2a', REL.sha, BLUE, 900); mark('n-app', 'done');
      chip(0, 'run'); await sleep(1400); chip(0, 'ok'); ev('tests passed', 'g'); chip(1, 'run'); await sleep(1400); chip(1, 'ok'); ev('scans clean', 'g'); }],
  ['CI: build, sign, SBOM', 'Built once, signed keylessly with cosign (the GitHub workflow is the identity), SBOM attached as an attestation.', ['docker', 'cosign', 'githubactions'],
    ['## 03 · build + sign', `$ cosign sign --yes $ECR/myeks/frontend@sha256:${REL.sha}…`, 'Retrieving signed certificate (Fulcio) · tlog entry created (Rekor)', '✓ signature + SBOM attestation pushed'],
    async () => { chip(2, 'run'); await sleep(1200); chip(2, 'ok'); chip(3, 'run'); ev('cosign: signed', 'g'); await sleep(1000); chip(3, 'ok'); chip(4, 'run'); await sleep(800); chip(4, 'ok'); }],
  ['Push the image to ECR', 'Tagged with the commit SHA, never "latest": every running version traces back to one commit.', ['docker', 'amazonwebservices'],
    ['## 04 · registry', `$ aws ecr describe-images --repository-name myeks/frontend --image-ids imageTag=${REL.sha}`, `  "imageTags": ["${REL.sha}"]   ✓`],
    async () => { hot('n-ci', 'n-ecr'); await travel('p3', `frontend:${REL.sha}`, '#2496ED', 1000); txt('ecrTag', `:${REL.sha} ✓ signed`); mark('n-ecr', 'done'); ev(`image pushed :${REL.sha}`, 'b'); }],
  ['CI writes the new tag to the gitops repo', 'CI never touches the cluster. It only commits the dev tag. Git is the single source of truth.', ['githubactions', 'github', 'helm'],
    ['## 05 · gitops', '$ git -C eks-platform-gitops log -1 --oneline', `a3f9e10 dev: frontend → ${REL.sha}`],
    async () => { hot('n-ci', 'n-gitops'); await travel('p4', `dev: tag → ${REL.sha}`, AMBER, 1500); txt('gDev', `dev:  tag ${REL.sha} ●`); mark('n-ci', 'done'); ev('gitops: dev tag updated', 'a'); }],
  ['Argo CD pulls the change', 'Argo CD runs inside the cluster and pulls from Git. Nothing outside the cluster can push into it.', ['argo'],
    ['## 06 · pull', '$ kubectl -n argocd get application frontend-dev', 'NAME           SYNC STATUS   HEALTH STATUS', 'frontend-dev   OutOfSync     Healthy'],
    async () => { hot('n-gitops', 'n-argo'); txt('argoState', 'OutOfSync → syncing'); await travel('p5', 'git pull', '#EF7B4D', 1100); ev('argo cd: frontend-dev → sync', 'a'); }],
  ['Only signed images may run', 'Before a pod starts, Kyverno checks the cosign signature against our GitHub workflow identity.', ['argo', 'kyverno'],
    ['## 07 · admission', `$ cosign verify $ECR/myeks/frontend:${REL.sha} \\`, '    --certificate-oidc-issuer https://token.actions.githubusercontent.com \\', "    --certificate-identity-regexp '^https://github.com/Ntnick-22/eks-platform-app/'", '✓ claims validated · transparency log · certificate identity'],
    async () => { hot('n-argo', 'n-ky'); $('nsDevBox').classList.add('hot'); await travel('p6', 'sync dev', '#EF7B4D', 1300); badge('kyDev', true); ev('kyverno: signature ✓', 'g'); await sleep(1000); }],
  ['Release in dev', 'Green pods start next to blue and are checked before they get traffic. Click a rollout in the cluster to see each strategy.', ['kubernetes', 'prometheus'],
    ['## 08 · dev release', '$ kubectl argo rollouts get rollout frontend-dev -n dev', `Images: frontend:${ST.feDev} (stable, ping) · frontend:${REL.sha} (canary, pong)`, '✓ green check passed → 100%'],
    async () => { ST.rolling = { ns: 'dev', app: 'frontend', tag: REL.sha }; hot('n-prom'); op('d-f2', 1); badge('chkDev', true); txt('chkDevT', 'green check…'); await sleep(1800);
      txt('chkDevT', 'green check ✓'); ev('green check: page + assets OK', 'g'); await sleep(900);
      fill('d-f1', GREEN); op('d-f2', 0); badge('kyDev', false); badge('chkDev', false); $('nsDevBox').classList.remove('hot'); txt('argoState', '14 apps · synced');
      ST.feDev = REL.sha; ST.devTag = REL.sha; ST.rolling = null; ev(`dev now serves ${REL.sha}`, 'g'); }],
  ['A human decides: promote', 'You look at dev, then run the promote workflow. The only manual step in the whole flow.', ['user', 'githubactions'],
    ['## 09 · promote', '$ gh workflow run promote.yml -R Ntnick-22/eks-platform-gitops -f app=all', '✓ Created workflow_dispatch event for promote.yml'],
    async () => { hot('n-gate'); await clickPromote(); ev('promote.yml started (app=all)', 'a'); }],
  ['Promotion is a Git change too', 'The workflow opens a PR that copies the dev tags to prod. Merged: Git says prod should change; the cluster has not changed yet.', ['githubactions', 'github'],
    ['## 10 · promote PR', '$ gh pr merge 41 --merge', `✓ prod: image.tag ${ST.prodTag} → ${REL.sha}`],
    async () => { hot('n-gate', 'n-gitops'); await travel('p8', `prod: tag → ${REL.sha}`, AMBER, 1700); txt('gProd', `prod: tag ${REL.sha} ●`); mark('n-gate', 'done'); ev('promote PR merged', 'a'); }],
  ['Argo CD syncs prod', 'Same pull and the same signature check, now for prod.', ['argo', 'kyverno'],
    ['## 11 · prod sync', '$ kubectl -n argocd get applications frontend-prod', 'frontend-prod   Synced   Progressing'],
    async () => { hot('n-gitops', 'n-argo'); txt('argoState', 'OutOfSync → syncing'); await travel('p5', 'git pull', '#EF7B4D', 900);
      $('nsProdBox').classList.add('hot'); hot('n-argo', 'n-ky'); await travel('p7', 'sync prod', '#EF7B4D', 900); badge('kyProd', true); await sleep(900); badge('kyProd', false); }],
  ['Frontend: blue-green switch', 'All green pods start and are checked; then the ALB moves 100% of visitors in one rule change.', ['argo', 'amazonwebservices'],
    ['## 12 · frontend', '$ kubectl argo rollouts get rollout frontend-prod -n prod', 'Step: 3/3   SetWeight: 100   ActualWeight: 100', '✓ Healthy · ping → pong'],
    async () => { ST.rolling = { ns: 'prod', app: 'frontend', tag: REL.sha }; hot('albNode'); await sleep(1100); fill('p-f1', GREEN); fill('p-f2', GREEN); ev('frontend prod: 100% green', 'g'); await sleep(1100); }],
  ['Backend: canary with an automatic bake', 'In the full demo the backend ships too: 20% of real requests first, then 5 minutes of metric checks. The metrics decide, not a person.', ['prometheus', 'argo'],
    ['## 13 · backend canary', '$ kubectl argo rollouts get rollout backend-prod -n prod', 'Step: 5/7 (analysis: bake)   SetWeight: 20', '$ sum(rate(http_requests_total{status=~"5..", rollouts_pod_template_hash="…"}[1m]))', '0', '✓ bake 50/50 → 50% → 100%'],
    async () => { hot('albNode', 'n-prom'); weight(20); ev('backend: 20%', 'a'); await sleep(900);
      for (let i = 1; i <= 5; i++) { ev(`bake ${i * 10}/50 ✓`, 'g'); await sleep(650); }
      weight(50); ev('backend: 50%', 'a'); await sleep(1300); weight(100); ev('backend: 100% · ping-pong swap', 'g'); await sleep(900); }],
  ['Released', 'Old pods leave after 30 s. Grafana shows the whole release; nobody had to watch it.', ['grafana', 'prometheus'],
    ['## 14 · verify', '$ curl -s https://eks.nt-nick.link/api/health', '{"status":"ok","service":"backend",…,"pod":"backend-prod-6d4f…-x2k9q"}'],
    async () => { ST.feProd = REL.sha; ST.prodTag = REL.sha; ST.rolling = null; hot('n-graf'); $('nsProdBox').classList.remove('hot'); txt('argoState', '14 apps · synced'); txt('promoteTxt', '▶ promote.yml');
      toast('✓ Released to production', `${REL.sha} "${short(REL.msg, 30)}" · 0 errors`); ev(`prod now serves ${REL.sha}`, 'g'); await sleep(2500); }],
] };

S.infra = { key: '2', name: 'Infra change', cmd: 'infra-change', sub: 'terraform PR → plan → approval → apply', chips: 'infra', steps: () => [
  ['You change the infrastructure', 'Example: add one more Spot instance type to the node group. Infrastructure changes go through a PR, like code.', ['git', 'terraform'],
    ['## 01 · example change', `$ git commit -m "${REL.msg}" && git push`, '✓ PR opened · terraform-plan.yml started'],
    async () => { hot('n-dev', 'n-infra'); await travel('p1b', short(REL.msg), '#9b6fe0', 1500); mark('n-dev', 'done'); ev('PR opened (infra repo)', 'b'); }],
  ['CI: format, lint, security', 'tflint and Trivy check the Terraform. Accepted risks live in a register with the ADR that explains each one.', ['githubactions', 'terraform', 'trivy'],
    ['## 02 · checks', '$ terraform fmt -check -recursive && terraform validate', 'Success! The configuration is valid.', '$ tflint --recursive && trivy config .', '✓ 0 new findings · 19 accepted risks (.trivyignore.yaml)'],
    async () => { hot('n-ci'); await travel('p2b', 'PR', '#9b6fe0', 900); mark('n-infra', 'done');
      chip(0, 'run'); await sleep(1100); chip(0, 'ok'); chip(1, 'run'); await sleep(1300); chip(1, 'ok'); ev('fmt · tflint · trivy ✓', 'g'); }],
  ['Plan on the PR', 'terraform plan runs with a read-only role and posts the exact diff on the PR. You review what will change before anything changes.', ['terraform', 'github'],
    ['## 03 · plan', '$ terraform plan', '  ~ module.eks.aws_eks_node_group.this', '      ~ instance_types = ["t4g.large", "m6g.large", "m7g.large"] -> [ …, "c7g.large" ]', 'Plan: 0 to add, 1 to change, 0 to destroy.'],
    async () => { chip(2, 'run'); await sleep(1600); chip(2, 'ok'); ev('plan: 1 to change', 'a'); }],
  ['Merge, then a human approves the apply', 'terraform-apply waits on the GitHub environment "infra": only the owner can approve it.', ['user', 'githubactions'],
    ['## 04 · approval', '# terraform-apply.yml → environment "infra" (required reviewer)', '⏸ Waiting for review', '✓ Approved'],
    async () => { chip(3, 'run'); hot('n-ci', 'n-dev'); await sleep(1500); chip(3, 'ok'); ev('environment infra: approved', 'a'); }],
  ['Apply, layer by layer', 'Five small Terraform states instead of one big one. Layers read each other through SSM parameters, so a change touches one layer only.', ['terraform', 'amazonwebservices'],
    ['## 05 · apply', '$ aws ssm get-parameter --name /myeks/eks/cluster_name --query Parameter.Value', '"myeks"', '$ terraform apply plan.tfplan     # live/02_eks', 'Apply complete! Resources: 0 added, 1 changed, 0 destroyed.'],
    async () => { chip(4, 'run'); hot('n-ci'); await travel('pI', 'apply 02_eks', '#9b6fe0', 1300); layer(1, 'run'); await sleep(1800); layer(1, 'on'); chip(4, 'ok'); ev('02_eks applied', 'g'); }],
  ['Apps stay up while nodes roll', 'PodDisruptionBudgets keep at least one pod of each app running while nodes are replaced.', ['kubernetes', 'amazoneks'],
    ['## 06 · node roll', '$ kubectl get nodes', 'ip-10-20-22-7     Ready', 'ip-10-20-23-160   Ready', '# PDB: minAvailable 1 per app → no outage'],
    async () => { for (const p of ['p-b1', 'p-f1', 'd-b1']) { op(p, .2); await sleep(500); op(p, 1); } ST.spot = 4; ev('nodes replaced, 0 errors', 'g');
      toast('✓ Infrastructure updated', 'plan reviewed · apply approved · 1 changed'); await sleep(2500); }],
] };

S.gch = { key: '', name: 'Config change', cmd: 'gitops-change', sub: 'desired state in Git → Argo CD', chips: 'gitops', steps: () => [
  ['You change the desired state', 'No code and no new image: just the chart values in the gitops repo (here: backend replicas in dev).', ['github', 'helm'],
    ['## 01 · gitops change', '$ git diff', `-  replicaCount: ${ST.devReplicas}`, `+  replicaCount: ${ST.devReplicas % 3 + 1}`],
    async () => { hot('n-gitops'); ev(`pushed "${REL.msg}" (gitops repo)`, 'b'); await travel('p4', short(REL.msg), AMBER, 1400, true); }],
  ['CI renders and checks the charts', 'helm lint, render with the real values, the same Kyverno policies the cluster uses, and the Argo Rollouts linter.', ['githubactions', 'helm', 'kyverno'],
    ['## 02 · charts.yml', '$ ci/kyverno-check.sh', 'pass: 22, fail: 0', '✓ render · policies · rollouts lint'],
    async () => { hot('n-ci'); for (let i = 0; i < 5; i++) { chip(i, 'run'); await sleep(550); chip(i, 'ok'); } ev('charts CI ✓', 'g'); }],
  ['Argo CD pulls and applies it', 'Within a few minutes Argo CD sees the new commit and makes the cluster match Git.', ['argo', 'kubernetes'],
    ['## 03 · sync', '$ kubectl -n argocd get application backend-dev', 'backend-dev   Synced   Healthy'],
    async () => { hot('n-gitops', 'n-argo'); await travel('p5', 'git pull', '#EF7B4D', 1000); $('nsDevBox').classList.add('hot'); await travel('p6', 'sync dev', '#EF7B4D', 1100);
      ST.devReplicas = ST.devReplicas % 3 + 1; op('d-b2', ST.devReplicas > 1 ? 1 : 0); fill('d-b2', BLUE); $('nsDevBox').classList.remove('hot');
      ev(`backend-dev now runs ${ST.devReplicas} replica(s)`, 'g'); toast('✓ Desired state applied', `backend-dev replicas = ${ST.devReplicas}`); await sleep(1500); }],
] };

S.life = { key: '3', name: 'Daily lifecycle', cmd: 'lifecycle', sub: 'nightly destroy → morning rebuild', steps: () => [
  ['22:00 UTC: the nightly destroy', 'A scheduled workflow tears everything down every night. Nothing that costs money by the hour survives.', ['clock', 'githubactions'],
    ['## 01 · schedule', '# .github/workflows/terraform-destroy.yml', 'on: { schedule: [ { cron: "0 22 * * *" } ] }', '▶ terraform-destroy started'],
    async () => { hot('n-ci'); ev('schedule fired 22:00 UTC', 'a'); await sleep(1600); }],
  ['Drain the apps first', 'Argo CD apps are removed first, so their controllers delete the ALB and volumes cleanly before Terraform runs.', ['argo', 'kubernetes'],
    ['## 02 · drain', '# remove Argo CD apps → controllers delete ALB, target groups, volumes', '✓ load balancers released'],
    async () => { hot('n-argo'); for (const p of ['d-f1', 'd-b1', 'p-f1', 'p-f2', 'p-b1', 'p-b2', 'p-b3', 'p-b4']) { op(p, .15); await sleep(160); }
      $('userTraffic').classList.add('asleep'); $('albNode').classList.add('asleep'); txt('argoState', 'apps removed'); ev('apps drained', 'a'); }],
  ['Snapshot the prod database', 'Prod data must survive: a final RDS snapshot is taken before the database goes away.', ['amazonrds'],
    ['## 03 · snapshot', '$ aws rds describe-db-snapshots --query "DBSnapshots[-1].[DBSnapshotIdentifier,Status]"', '[ "myeks-prod-20261209-2200", "available" ]'],
    async () => { hot('n-rds'); txt('rdsTxt', 'snapshot…'); await sleep(1600); txt('rdsTxt', '✓ myeks-prod-…-2200'); ev('rds snapshot available', 'g'); }],
  ['Destroy, top layer first', 'Layers go in reverse order: data, platform, cluster, network.', ['terraform'],
    ['## 04 · destroy', '$ terraform destroy   # 04_data → 03_platform → 02_eks → 01_network', 'Destroy complete!'],
    async () => { hot('n-ci'); for (let i = 3; i >= 0; i--) { layer(i, 'run'); await sleep(700); layer(i, 'off'); } asleep(true); txt('rdsTxt', 'deleted (snapshot kept)'); ev('all layers destroyed', 'a'); }],
  ['The cluster sleeps', 'Overnight only the cheap, persistent parts remain: state and log buckets, ECR images, DNS, the budget alarm.', ['amazons3'],
    ['## 05 · night', '$ aws eks list-clusters', '{ "clusters": [] }', '# kept: tfstate + Loki S3 buckets · ECR · Route 53 · budget alarm'],
    async () => { hot('n-s3', 'n-ecr'); $('moon').classList.add('show'); ev('cluster asleep', 'b'); await sleep(3000); $('moon').classList.remove('show'); }],
  ['Morning: bring-up', 'One workflow run rebuilds everything, again behind the owner\'s approval.', ['githubactions', 'terraform', 'user'],
    ['## 06 · bring-up', '$ gh workflow run terraform-apply.yml -R Ntnick-22/eks-platform-infra', '⏸ waiting for approval (environment infra) → ✓', 'Apply complete!  01_network → 02_eks → 03_platform → 04_data'],
    async () => { hot('n-ci', 'n-dev'); asleep(false); $('userTraffic').classList.add('asleep'); $('albNode').classList.add('asleep');
      for (let i = 0; i < 4; i++) { layer(i, 'run'); await sleep(800); layer(i, 'on'); } ev('layers 01–04 applied', 'g'); }],
  ['The database comes back from the snapshot', '04_data restores the newest snapshot, so prod data is exactly what it was last night.', ['amazonrds', 'terraform'],
    ['## 07 · restore', 'snapshot_identifier = "myeks-prod-20261209-2200"', '✓ RDS available (restored)'],
    async () => { hot('n-rds'); txt('rdsTxt', 'restoring…'); await sleep(1500); txt('rdsTxt', 'PostgreSQL 17 ✓'); }],
  ['Argo CD rebuilds every app from Git', 'The cluster has no memory of yesterday; Git does. Argo CD recreates all 14 apps on its own.', ['argo', 'kubernetes'],
    ['## 08 · gitops bootstrap', '$ kubectl get applications -n argocd', '14 apps   Synced   Healthy'],
    async () => { hot('n-argo'); for (const p of ['d-f1', 'd-b1', 'p-f1', 'p-f2', 'p-b1', 'p-b2', 'p-b3', 'p-b4']) { op(p, 1); await sleep(160); }
      $('userTraffic').classList.remove('asleep'); $('albNode').classList.remove('asleep'); txt('argoState', '14 apps · synced'); ev('platform back', 'g');
      toast('✓ Good morning', 'rebuilt from code · data restored · 14 apps synced'); await sleep(2500); }],
] };

S.sec = { key: '4', name: 'Security gate', cmd: 'security-gate', sub: 'bad images never run', chips: 'gitops', steps: () => [
  ['A risky change to the gitops repo', 'Someone sets a backend image to ":latest" in a PR. Mutable tags mean nobody knows what really runs.', ['github', 'helm'],
    ['## 01 · the mistake', '$ yq -i \'.image.tag = "latest"\' helm-charts/backend/values-dev.yaml', '$ gh pr create --fill'],
    async () => { hot('n-gitops'); await travel('p4', 'tag: latest', RED, 1500, true); ev('gitops PR opened', 'b'); }],
  ['CI renders the charts and applies the policies', 'The same Kyverno policies the cluster uses run in CI on the rendered manifests.', ['githubactions', 'helm', 'kyverno'],
    ['## 02 · gitops CI', '$ ci/kyverno-check.sh', '✕ backend-dev: image tag ":latest" is not allowed', '✕ check "policies" failed · merge blocked'],
    async () => { hot('n-ci'); chip(0, 'run'); await sleep(800); chip(0, 'ok'); chip(1, 'run'); await sleep(800); chip(1, 'ok');
      chip(2, 'run'); await sleep(1200); chip(2, 'bad'); chip(4, 'bad'); mark('n-ci', 'bad'); ev('policy failed: :latest', 'r'); }],
  ['Someone bypasses Git', 'Even with direct cluster access, an unsigned image is stopped at the door: the admission webhook checks the signature.', ['kyverno', 'kubernetes'],
    ['## 03 · admission', '$ kubectl run test -n dev --image=$ECR/myeks/backend:unsigned', 'Error from server: admission webhook denied the request:', '  verify-image-signatures: no matching signatures', '# Enforce from 2026-12-15 · today: Audit (reported, not blocked)'],
    async () => { hot('n-ky'); await travel('p6', 'unsigned image', RED, 1300); badge('kyDeny', true); mark('n-ky', 'bad'); ev('admission denied: unsigned', 'r'); await sleep(1600); }],
  ['Everything is on record', 'Policy reports keep every pass and fail; Grafana and Loki show who tried what.', ['kyverno', 'loki'],
    ['## 04 · evidence', '$ kubectl get policyreport -n dev', 'PASS 22   FAIL 1   (unsigned image)'],
    async () => { hot('n-loki'); toast('✕ Blocked twice', 'in CI before merge · at admission in the cluster', true); await sleep(2500); }],
] };

S.roll = { key: '5', name: 'Rollback', cmd: 'rollback', sub: 'a bad canary undoes itself', steps: () => [
  ['A bad version reaches the prod canary', 'It passed tests, but under real traffic it returns errors. 20% of requests hit it.', ['argo'],
    ['## 01 · canary', '$ kubectl argo rollouts get rollout backend-prod -n prod', 'Step: 5/7 (analysis: bake)   SetWeight: 20'],
    async () => { hot('albNode'); $('nsProdBox').classList.add('hot'); weight(20); ev('backend: 20% on 7e01bd2', 'a'); await sleep(1500); }],
  ['The bake catches it', 'Measurement 6 of the bake: the canary error rate is 7%, over the 1% limit.', ['prometheus'],
    ['## 02 · measurement', 'error-rate = 0.07     (failureCondition: result >= 0.01)', '✕ AnalysisRun Failed'],
    async () => { hot('n-prom'); for (let i = 1; i <= 5; i++) { ev(`bake ${i * 5}/50 ✓`, 'g'); await sleep(450); } weight(20, true); mark('n-prom', 'bad'); ev('error-rate 7% ✕', 'r'); await sleep(1200); }],
  ['Automatic abort', 'No human needed: the ALB sends 100% back to the stable version within seconds, the canary pods go away.', ['argo', 'amazonwebservices'],
    ['## 03 · abort', 'Status:   ✖ Degraded', 'Message:  RolloutAborted: metric "error-rate" assessed Failed', 'ActualWeight: 0   → 100% on stable'],
    async () => { hot('albNode'); weight(0); $('nsProdBox').classList.remove('hot'); ev('aborted · 100% stable', 'a'); await sleep(1400); }],
  ['You find out, calmly', 'Users saw errors for a few seconds at 20%. You get the event, look at the logs, and fix forward through the same pipeline.', ['bell', 'loki', 'grafana'],
    ['## 04 · after', '# planned: PrometheusRule "RolloutAborted" → Alertmanager → SNS email', '$ git revert HEAD && git push     # or fix forward', '→ same pipeline: test, sign, dev, promote, canary'],
    async () => { hot('n-am', 'n-loki'); txt('amTxt', '1 alert'); mark('n-am', 'bad'); toast('↺ Rolled back automatically', 'canary error rate 7% > 1% · stable kept serving', true); await sleep(2500); }],
] };

const ORDER = ['app', 'infra', 'life', 'sec', 'roll'];

/* ---------- engine (demo loop and sandbox share it) ---------- */
async function play(kind, from = 0, to = Infinity, fresh = true) {
  const sc = S[kind], steps = sc.steps(), end = Math.min(to, steps.length);
  if (fresh) { reset(sc.chips || 'app'); $('termEv').innerHTML = ''; t0 = performance.now(); }
  $('tl').innerHTML = '<i></i>'.repeat(steps.length);
  txt('promptCmd', mode === 'sandbox' ? './sandbox' : `./watch --scenario ${sc.cmd}`);
  for (let i = from; i < end; i++) {
    const [title, desc, tools, cmds, act] = steps[i];
    caption(i + 1, steps.length, title, desc, tools);
    await Promise.all([act(), term(cmds)]); await sleep(600);
  }
}
async function demoLoop() {
  const my = gen;
  for (;;) {
    try { ST = { ...DEFAULT }; REL = { sha: '9f3e2aa', msg: 'feat: new header' }; txt('clock', S[current].name.toLowerCase() + ' · running');
      caption(0, 0, S[current].name, S[current].sub, [], 'DEMO'); await play(current); await sleep(1800); }
    catch (e) { if (!(e instanceof Restart)) throw e; return; }
    if (my !== gen) return;
  }
}
function select(kind) {
  current = kind; mode = 'demo'; gen++; userPaused = false; setPaused(false); ST.busy = false; ST.waiting = null;
  $('sbx').classList.remove('show'); showTab('cmd');
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.k === kind));
  setTimeout(demoLoop, 120);
}
$('tabs').innerHTML = ORDER.map((k) => `<div class="tab" data-k="${k}"><kbd>${S[k].key}</kbd>${S[k].name}</div>`).join('');
document.querySelectorAll('.tab').forEach((t) => t.onclick = () => select(t.dataset.k));
function setPaused(p) { paused = p; txt('bPlay', p ? '▶ Play' : '❚❚ Pause'); }
$('bPlay').onclick = () => { userPaused = !paused; setPaused(!paused); };
document.querySelectorAll('[data-speed]').forEach((b) => b.onclick = () => { speed = +b.dataset.speed; document.querySelectorAll('[data-speed]').forEach((x) => x.classList.toggle('on', x === b)); });
$('bRestart').onclick = () => (mode === 'sandbox' ? enterSandbox(true) : select(current));

/* =================== SANDBOX: a fake shell over the 3 repos =================== */
const FS = {
  '~': ['app/', 'gitops/', 'infra/', 'README.txt'],
  '~/app': ['README.md', 'frontend/', 'backend/', '.github/'],
  '~/app/frontend': ['Dockerfile', 'index.html', 'nginx.conf', 'package.json', 'src/'],
  '~/app/frontend/src': ['platform/', 'styles.css'],
  '~/app/frontend/src/platform': ['main.js', 'lib/'],
  '~/app/backend': ['app.py', 'Dockerfile', 'requirements.txt', 'tests/'],
  '~/app/backend/tests': ['test_api.py'],
  '~/app/.github': ['workflows/'], '~/app/.github/workflows': ['backend.yml', 'frontend.yml', 'sonar.yml', 'repo-checks.yml'],
  '~/gitops': ['apps/', 'helm-charts/', 'platform/', 'ci/', '.github/'],
  '~/gitops/apps': ['argo-rollouts.yaml', 'kyverno.yaml', 'monitoring.yaml', 'loki.yaml', 'alloy.yaml', 'product-apps.yaml'],
  '~/gitops/helm-charts': ['backend/', 'frontend/', 'postgres-dev/'],
  '~/gitops/helm-charts/backend': ['Chart.yaml', 'values.yaml', 'values-dev.yaml', 'values-prod.yaml', 'templates/'],
  '~/gitops/helm-charts/backend/templates': ['rollout.yaml', 'analysistemplate.yaml', 'service.yaml', 'ingress.yaml', 'networkpolicy.yaml'],
  '~/gitops/helm-charts/frontend': ['Chart.yaml', 'values.yaml', 'values-dev.yaml', 'values-prod.yaml', 'templates/'],
  '~/gitops/helm-charts/frontend/templates': ['rollout.yaml', 'analysistemplate.yaml', 'service.yaml', 'ingress.yaml'],
  '~/gitops/helm-charts/postgres-dev': ['Chart.yaml', 'values.yaml'],
  '~/gitops/platform': ['policies/', 'dashboards/', 'secret-stores/'], '~/gitops/platform/policies': ['verify-image-signatures.yaml', 'disallow-latest-tag.yaml'],
  '~/gitops/platform/dashboards': ['backend.yaml'], '~/gitops/platform/secret-stores': ['aws.yaml'],
  '~/gitops/ci': ['kyverno-check.sh'], '~/gitops/.github': ['workflows/'], '~/gitops/.github/workflows': ['charts.yml', 'promote.yml'],
  '~/infra': ['live/', 'modules/', '.github/'],
  '~/infra/live': ['00_bootstrap/', '01_network/', '02_eks/', '03_platform/', '04_data/'],
  '~/infra/live/00_bootstrap': ['main.tf', 'alerts.tf'], '~/infra/live/01_network': ['main.tf', 'outputs.tf'],
  '~/infra/live/02_eks': ['main.tf', 'variables.tf', 'terraform.tfvars'], '~/infra/live/03_platform': ['main.tf', 'data.tf'], '~/infra/live/04_data': ['main.tf', 'secret.tf'],
  '~/infra/modules': ['eks_cluster/', 'network/'], '~/infra/modules/eks_cluster': ['main.tf'], '~/infra/modules/network': ['main.tf'],
  '~/infra/.github': ['workflows/'], '~/infra/.github/workflows': ['terraform-plan.yml', 'terraform-apply.yml', 'terraform-destroy.yml', 'terraform-lint.yml'],
};
const FILES = {
  '~/README.txt': 'Welcome to the myeks sandbox.\nThree repos, one platform. Everything here is demo data: nothing runs, nothing is stored.\nTry: cd app && git status',
  '~/app/README.md': '# eks-platform-app\nFrontend (Vite + plain JavaScript, static, nginx) + backend (Flask, PostgreSQL).\nCI: lint, tests, Trivy, SonarQube, build, cosign sign, SBOM, then a dev tag commit to gitops.',
  '~/app/frontend/index.html': '<header class="topbar">\n  <h1>myeks</h1>\n</header>',
  '~/app/backend/app.py': '@app.get("/api/health")\ndef health():\n    ...\n    return jsonify({"status": "ok", "database": db_status, "pod": socket.gethostname()})',
  '~/gitops/helm-charts/backend/values-dev.yaml': () => `rollout:\n  enabled: true\n  steps:\n    - setCanaryScale: { replicas: 1 }\n    - analysis: true\n    - setWeight: 100\nreplicaCount: ${ST.devReplicas}`,
  '~/gitops/helm-charts/backend/templates/rollout.yaml': 'strategy:\n  canary:\n    pingPong:\n      pingService: backend-<env>\n      pongService: backend-<env>-canary\n    trafficRouting:\n      alb: { ingress: backend-<env>, rootService: backend-<env> }',
  '~/gitops/.github/workflows/promote.yml': 'on:\n  workflow_dispatch:\n    inputs:\n      app: { type: choice, options: [all, backend, frontend], default: all }\n# copies the dev image tags to prod in a PR',
  '~/infra/live/02_eks/terraform.tfvars': () => `node_instance_types = ["t4g.large", "m6g.large", "m7g.large"${ST.spot > 3 ? ', "c7g.large"' : ''}]   # Spot, Graviton`,
  '~/infra/.github/workflows/terraform-destroy.yml': 'on:\n  schedule:\n    - cron: "0 22 * * *" # 22:00 UTC safety net: nothing daily survives the night',
  '~/gitops/ci/kyverno-check.sh': '# helm template → turn workloads (incl. Argo Rollouts) into Pods → kyverno apply\n# negative test: the same workloads tagged :latest must be rejected',
};
const CHANGE = {
  app: { file: 'frontend/index.html', diff: () => ['-  <h1>myeks</h1>', '+  <h1>myeks · now with a brand-new header</h1>'], kind: 'app' },
  gitops: { file: 'helm-charts/backend/values-dev.yaml', diff: () => [`-replicaCount: ${ST.devReplicas}`, `+replicaCount: ${ST.devReplicas % 3 + 1}`], kind: 'gch' },
  infra: { file: 'live/02_eks/terraform.tfvars', diff: () => ['-node_instance_types = ["t4g.large", "m6g.large", "m7g.large"]', '+node_instance_types = ["t4g.large", "m6g.large", "m7g.large", "c7g.large"]'], kind: 'infra' },
};
let GIT, cwd = '~', hist = [], hpos = 0;
function freshGit() {
  return {
    app: { st: 'modified', msg: null, log: ['12a191c Merge pull request #20 from Ntnick-22/feat/health-pod-name', 'f5833cf Merge pull request #19 from Ntnick-22/feat/frontend-pingpong-release', '3535370 Merge pull request #17 from Ntnick-22/docs/readme'] },
    gitops: { st: 'modified', msg: null, log: ['b859b59 Merge pull request #40 from Ntnick-22/fix-grafana-memory', '111df46 Merge pull request #39 from Ntnick-22/chore-frontend-prod-warmup-off', 'e761658 Merge pull request #38 from Ntnick-22/feat-frontend-prod-bluegreen'] },
    infra: { st: 'modified', msg: null, log: ['833925e Merge pull request #32 from Ntnick-22/feat/kyverno-ecr-read', '…'] },
  };
}
const MISSIONS = [['ship', 'ship an app change to dev'], ['promote', 'promote it to prod (you are the human gate)'], ['infra', 'change infra and approve the apply'], ['gitops', 'scale a service through Git'], ['explore', 'find your pod with kubectl']];
let done = new Set();
function renderMissions() { $('missions').innerHTML = MISSIONS.map(([k, t]) => `<span class="mission ${done.has(k) ? 'done' : ''}">${done.has(k) ? '✓' : '○'} ${t}</span>`).join(''); }
function complete(k) { if (!done.has(k)) { done.add(k); renderMissions(); out(`★ mission complete: ${MISSIONS.find((m) => m[0] === k)[1]}  (${done.size}/${MISSIONS.length})`, 'g'); } }

const repoOf = (p) => (p.split('/')[1] || null);
function out(text, cls = '') { const d = document.createElement('div'); d.className = 'o ' + cls; d.textContent = text; $('playOut').append(d); $('play').scrollTop = $('play').scrollHeight; }
function outLines(lines, cls) { lines.forEach((l) => out(l, cls)); }
function ps1() { $('ps1').innerHTML = ''; const a = document.createTextNode('visitor@myeks:'), i = document.createElement('i'); i.textContent = cwd; $('ps1').append(a, i, document.createTextNode('$')); }
function resolve(p) {
  if (!p || p === '.') return cwd;
  let parts = p.startsWith('~') ? p.split('/') : (cwd + '/' + p).split('/');
  const res = [];
  for (const x of parts) { if (!x || x === '.') continue; if (x === '..') { if (res.length > 1) res.pop(); } else res.push(x.replace(/\/$/, '')); }
  return res.join('/') || '~';
}
const h10 = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h.toString(36).padStart(7, '0').slice(0, 10); };
const hex7 = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h.toString(16).padStart(8, '0').slice(0, 7); };
const podName = (app, ns, tag, i) => `${app}-${ns}-${h10(app + tag).slice(0, 9)}-${h10(tag + i + ns).slice(0, 5)}`;
function pods(ns) {
  const P = [];
  if (ns === 'dev' || ns === 'prod') {
    const fe = ns === 'dev' ? ST.feDev : ST.feProd, be = ns === 'dev' ? ST.devTag : ST.prodTag;
    const nfe = ns === 'dev' ? 1 : 2, nbe = ns === 'dev' ? ST.devReplicas : 2;
    for (let i = 0; i < nfe; i++) P.push([podName('frontend', ns, fe, i), '1/1', 'Running', '0', fe]);
    for (let i = 0; i < nbe; i++) P.push([podName('backend', ns, be, i), '1/1', 'Running', '0', be]);
    if (ST.rolling && ST.rolling.ns === ns) P.push([podName(ST.rolling.app, ns, ST.rolling.tag, 9), '1/1', 'Running', '0', ST.rolling.tag + ' (new)']);
    if (ns === 'dev') P.push(['postgres-dev-0', '1/1', 'Running', '0', 'postgres:17']);
  }
  if (ns === 'argocd') ['argocd-server-6f9c8', 'argocd-repo-server-7d4b2', 'argocd-application-controller-0'].forEach((n) => P.push([n, '1/1', 'Running', '0', '']));
  if (ns === 'monitoring') ['prometheus-monitoring-kube-prometheus-prometheus-0', 'monitoring-grafana-76f7df95f7-6mgcg', 'loki-0', 'alloy-54f98c8cdb-ghg9w'].forEach((n) => P.push([n, '2/2', 'Running', '0', '']));
  if (ns === 'kyverno') ['kyverno-admission-controller-5c7d9', 'kyverno-reports-controller-8b2f1'].forEach((n) => P.push([n, '1/1', 'Running', '0', '']));
  return P;
}
const pad = (s, n) => (s + ' '.repeat(n)).slice(0, Math.max(n, s.length + 1));
function nsArg(a) { const i = a.indexOf('-n'), j = a.indexOf('--namespace'); if (a.includes('-A') || a.includes('--all-namespaces')) return '*'; if (i >= 0) return a[i + 1]; if (j >= 0) return a[j + 1]; return 'default'; }
const NSS = ['dev', 'prod', 'argocd', 'monitoring', 'kyverno'];

function kubectl(a) {
  const ns = nsArg(a), verb = a[0];
  if (!verb) return out('usage: kubectl get|describe|logs|argo rollouts …', 'd');
  if (['delete', 'apply', 'edit', 'patch', 'scale', 'exec', 'run', 'create', 'set'].includes(verb))
    return out(`Error from server (Forbidden): visitors have the "view" role. In this platform changes go through Git: try git push in ~/gitops.`, 'r');
  if (verb === 'argo') return rollouts(a.slice(1), ns);
  if (verb === 'get') {
    const res = (a[1] || '').toLowerCase();
    const nss = ns === '*' ? NSS : [ns];
    if (['pods', 'pod', 'po'].includes(res)) {
      if (nss.length === 1 && !pods(nss[0]).length) return out(`No resources found in ${ns} namespace. (try -n dev, -n prod or -A)`, 'd');
      out((ns === '*' ? pad('NAMESPACE', 12) : '') + pad('NAME', 46) + pad('READY', 7) + pad('STATUS', 9) + 'RESTARTS', 'd');
      nss.forEach((n) => pods(n).forEach((p) => out((ns === '*' ? pad(n, 12) : '') + pad(p[0], 46) + pad(p[1], 7) + pad(p[2], 9) + p[3])));
      if (nss.includes('dev') || nss.includes('prod')) complete('explore');
      return;
    }
    if (['deploy', 'deployment', 'deployments'].includes(res)) return out(`No resources found in ${ns === '*' ? 'dev/prod' : ns}: the apps run as Argo Rollouts, not Deployments. Try: kubectl get rollouts -n ${ns === '*' || ns === 'default' ? 'prod' : ns}`, 'a');
    if (['rollouts', 'rollout', 'ro'].includes(res)) {
      const list = nss.filter((n) => n === 'dev' || n === 'prod'); if (!list.length) return out(`No resources found in ${ns} namespace.`, 'd');
      out(pad('NAME', 16) + pad('DESIRED', 9) + pad('CURRENT', 9) + pad('UP-TO-DATE', 12) + 'AVAILABLE', 'd');
      list.forEach((n) => [['frontend', n === 'dev' ? 1 : 2], ['backend', n === 'dev' ? ST.devReplicas : 2]].forEach(([app, r]) => out(pad(`${app}-${n}`, 16) + pad(String(r), 9) + pad(String(r), 9) + pad(String(r), 12) + r)));
      return;
    }
    if (['svc', 'service', 'services'].includes(res)) {
      const list = nss.filter((n) => n === 'dev' || n === 'prod'); if (!list.length) return out(`No resources found in ${ns} namespace.`, 'd');
      out(pad('NAME', 26) + pad('TYPE', 11) + 'PORT(S)', 'd');
      list.forEach((n) => [`backend-${n}`, `backend-${n}-canary`, `frontend-${n}`, `frontend-${n}-preview`].forEach((s) => out(pad(s, 26) + pad('ClusterIP', 11) + '80/TCP')));
      out('# ping-pong: each app has two Services that take turns being live', 'd'); return;
    }
    if (['nodes', 'node', 'no'].includes(res)) { out(pad('NAME', 46) + pad('STATUS', 8) + 'INSTANCE', 'd'); out(pad('ip-10-20-22-7.eu-west-1.compute.internal', 46) + pad('Ready', 8) + 't4g.large (spot)'); out(pad('ip-10-20-23-160.eu-west-1.compute.internal', 46) + pad('Ready', 8) + 'm6g.large (spot)'); return; }
    if (['ns', 'namespace', 'namespaces'].includes(res)) { out('NAME', 'd'); ['default', 'dev', 'prod', 'argocd', 'argo-rollouts', 'kyverno', 'monitoring', 'external-secrets', 'kube-system'].forEach((n) => out(n)); return; }
    if (['applications', 'application', 'app', 'apps'].includes(res)) return argocd(['app', 'list']);
    if (['ingress', 'ing'].includes(res)) { out(pad('NAME', 16) + pad('CLASS', 7) + 'HOSTS', 'd'); out(pad('backend-prod', 16) + pad('alb', 7) + 'eks.nt-nick.link'); out(pad('frontend-prod', 16) + pad('alb', 7) + 'eks.nt-nick.link'); return; }
    return out(`error: the server doesn't have a resource type "${a[1] || ''}" in this sandbox. Try: pods, rollouts, svc, nodes, ns, applications`, 'r');
  }
  if (verb === 'logs') {
    const name = a[1]; if (!name) return out('usage: kubectl logs <pod> -n <namespace>', 'd');
    if (name.startsWith('backend')) return outLines(['GET /api/users 200 4ms', 'GET /api/stats 200 3ms', 'GET /api/ready 200 1ms', 'GET /api/health 200 2ms', 'GET /metrics 200 5ms']);
    if (name.startsWith('frontend')) return outLines(['"GET / HTTP/1.1" 200 812', '"GET /assets/index-Dy0potaL.js HTTP/1.1" 200 61204', '"GET /healthz HTTP/1.1" 200 3']);
    if (name.startsWith('postgres')) return outLines(['LOG:  database system is ready to accept connections']);
    return out(`Error from server (NotFound): pods "${name}" not found`, 'r');
  }
  if (verb === 'describe') {
    const name = a[2] || a[1]; if (!name) return out('usage: kubectl describe pod <pod> -n <namespace>', 'd');
    const all = NSS.flatMap((n) => pods(n).map((p) => [n, ...p])); const p = all.find((x) => x[1] === name);
    if (!p) return out(`Error from server (NotFound): pods "${name}" not found`, 'r');
    return outLines([`Name:         ${p[1]}`, `Namespace:    ${p[0]}`, `Status:       ${p[3]}`, `Image:        $ECR/myeks/${p[1].split('-')[0]}:${(p[5] || '').split(' ')[0]}  (signed ✓)`,
      'Readiness Gates:  target-health.elbv2.k8s.aws/…  True   (the ALB says healthy)', 'Security:     runAsNonRoot · readOnlyRootFilesystem · drop ALL capabilities']);
  }
  if (verb === 'top') return outLines([pad('NAME', 46) + 'CPU   MEMORY', ...pods('prod').map((p) => pad(p[0], 46) + '6m    48Mi')]);
  return out(`kubectl ${verb}: not available in this sandbox. Try: get, describe, logs, argo rollouts get rollout`, 'd');
}
function rollouts(a, ns) {
  if (a[0] !== 'rollouts') return out('usage: kubectl argo rollouts get rollout <name> -n <ns>', 'd');
  if (a[1] === 'promote' || a[1] === 'abort' || a[1] === 'undo') return out(`Forbidden: visitors can only look. (In this platform the canary decides by itself; humans promote through promote.yml.)`, 'r');
  if (a[1] === 'list') return kubectl(['get', 'rollouts', '-n', ns === 'default' ? 'prod' : ns]);
  if (a[1] !== 'get') return out('usage: kubectl argo rollouts get rollout <name> -n <ns>', 'd');
  const name = a[3] || a[2]; const n = (name || '').endsWith('-dev') ? 'dev' : (name || '').endsWith('-prod') ? 'prod' : null;
  if (!n || !/^(frontend|backend)-(dev|prod)$/.test(name)) return out(`Error: rollouts.argoproj.io "${name || ''}" not found. Try backend-prod, frontend-dev …`, 'r');
  const app = name.split('-')[0], tag = app === 'frontend' ? (n === 'dev' ? ST.feDev : ST.feProd) : (n === 'dev' ? ST.devTag : ST.prodTag);
  const roll = ST.rolling && ST.rolling.ns === n && ST.rolling.app === app;
  outLines([`Name:            ${name}`, `Namespace:       ${n}`, roll ? 'Status:          ◌ Progressing' : 'Status:          ✔ Healthy',
    `Strategy:        ${app === 'frontend' ? 'Canary (blue-green: setCanaryScale 100% → check → setWeight 100)' : 'Canary (20% → 5-min bake → 50% → 100%)'}`,
    `Images:          $ECR/myeks/${app}:${tag} (stable, ping)`, ...(roll ? [`                 $ECR/myeks/${app}:${ST.rolling.tag} (canary, pong)`] : []),
    `Replicas:        desired ${app === 'frontend' ? (n === 'dev' ? 1 : 2) : n === 'dev' ? ST.devReplicas : 2} · ready all`]);
}
function argocd(a) {
  if (a[0] !== 'app' || a[1] !== 'list') return out('usage: argocd app list', 'd');
  out(pad('NAME', 24) + pad('SYNC', 9) + 'HEALTH', 'd');
  ['root', 'alloy', 'argo-rollouts', 'backend-dev', 'backend-prod', 'frontend-dev', 'frontend-prod', 'kyverno', 'loki', 'monitoring', 'platform-dashboards', 'platform-policies', 'platform-secret-stores', 'postgres-dev']
    .forEach((n) => out(pad(n, 24) + pad(ST.busy && /dev|prod/.test(n) ? 'OutOfSync' : 'Synced', 9) + (ST.busy && /dev|prod/.test(n) ? 'Progressing' : 'Healthy')));
}
function git(a) {
  const r = repoOf(cwd); if (!r) return out('fatal: not a git repository. cd into app, gitops or infra first.', 'r');
  const G = GIT[r], c = CHANGE[r];
  switch (a[0]) {
    case 'status':
      out('On branch main', 'd');
      if (G.st === 'modified') return outLines(['Changes not staged for commit:', `        modified:   ${c.file}   (demo change, ready for you)`, 'hint: git add . && git commit -m "your message" && git push'], 'a');
      if (G.st === 'staged') return outLines(['Changes to be committed:', `        modified:   ${c.file}`], 'g');
      if (G.st === 'committed') return out("Your branch is ahead of 'origin/main' by 1 commit. (use \"git push\")", 'a');
      return out('nothing to commit, working tree clean', 'd');
    case 'diff': if (G.st !== 'modified' && G.st !== 'staged') return out('(no changes)', 'd'); out(`--- a/${c.file}\n+++ b/${c.file}`, 'd'); c.diff().forEach((l) => out(l, l[0] === '+' ? 'g' : 'r')); return;
    case 'log': return G.log.slice(0, 6).forEach((l, i) => out(l, i ? '' : 'a'));
    case 'add': if (!a[1]) return out('Nothing specified, nothing added. (try git add .)', 'd'); if (G.st !== 'modified') return out('nothing to add', 'd'); G.st = 'staged'; return;
    case 'commit': {
      const i = a.indexOf('-m'); const msg = i >= 0 ? (a[i + 1] || '').trim() : '';
      if (G.st !== 'staged') return out(G.st === 'modified' ? 'no changes added to commit (use "git add .")' : 'nothing to commit', 'r');
      if (!msg) return out('error: switch `m` requires a value  (git commit -m "your message")', 'r');
      G.st = 'committed'; G.msg = msg.slice(0, 60); G.sha = hex7(msg + Date.now());
      return out(`[main ${G.sha}] ${G.msg}\n 1 file changed, 1 insertion(+), 1 deletion(-)`);
    }
    case 'push':
      if (G.st !== 'committed') return out(G.st === 'pushed' ? 'Everything up-to-date' : 'Everything up-to-date (commit something first)', 'd');
      if (ST.busy) return out('⏳ a pipeline is already running: watch the map, then push again.', 'a');
      G.st = 'pushed'; G.log.unshift(`${G.sha} ${G.msg}`);
      out(`To github.com:Ntnick-22/eks-platform-${r}.git\n   ${G.log[1].split(' ')[0]}..${G.sha}  main -> main`);
      return pipeline(r, G);
    default: return out('git: try status, diff, add, commit -m "…", push, log', 'd');
  }
}
async function runSandbox(kind, from, to, fresh) {
  const my = gen; ST.busy = true;
  try { await play(kind, from, to, fresh); } catch (e) { if (!(e instanceof Restart)) throw e; return false; } finally { if (my === gen) ST.busy = false; }
  return my === gen;
}
async function pipeline(r, G) {
  REL = { sha: G.sha, msg: G.msg };
  out(r === 'infra' ? '▶ terraform-plan.yml started → watch the map' : r === 'gitops' ? '▶ charts.yml started → watch the map' : '▶ CI started: test → scan → build → sign → gitops → dev. Watch the map ↑', 'b');
  const fin = () => { G.st = 'modified'; ps1(); };
  if (r === 'app') {
    ST.appMsg = G.msg;
    if (!(await runSandbox('app', 0, 8, true))) return;
    complete('ship'); fin(); ST.waiting = 'promote';
    out(`✓ dev now serves ${G.sha}. You are the human gate: check it, then promote:`, 'g'); out('    gh workflow run promote.yml -f app=all', 'a'); chipsFor();
  } else if (r === 'gitops') {
    if (!(await runSandbox('gch', 0, 3, true))) return; complete('gitops'); fin(); out(`✓ Git and the cluster agree again. Check: kubectl get pods -n dev`, 'g'); chipsFor();
  } else {
    if (!(await runSandbox('infra', 0, 3, true))) return; ST.waiting = 'approve';
    out('⏸ terraform-apply.yml is waiting for review (environment "infra"). Approve it:', 'a'); out('    approve        (in real life: GitHub → Review deployments)', 'a'); chipsFor();
  }
}
async function gh(a) {
  if (a[0] === 'workflow' && a[1] === 'run' && (a[2] || '').startsWith('promote')) {
    if (ST.busy) return out('⏳ wait for the running pipeline to finish', 'a');
    if (ST.devTag === ST.prodTag && ST.feDev === ST.feProd) return out(`nothing to promote: prod already runs ${ST.prodTag}. Ship a change to dev first (cd ~/app).`, 'd');
    ST.waiting = null; REL = { sha: ST.feDev, msg: ST.appMsg || 'promote' }; out('✓ Created workflow_dispatch event for promote.yml → watch the map', 'g');
    if (await runSandbox('app', 8, 14, true)) { complete('promote'); out(`✓ prod now serves ${ST.prodTag}. You shipped to production. 🚀`, 'g'); chipsFor(); }
    return;
  }
  if (a[0] === 'workflow' && a[1] === 'run') return out(`could not find workflow "${a[2] || ''}". In this sandbox: promote.yml`, 'r');
  if (a[0] === 'run' && a[1] === 'list') return outLines(['✓  backend     main  push       2m20s', '✓  sonar       main  push       1m47s', '✓  charts      main  push       0m31s', '✓  promote     main  dispatch   0m18s']);
  return out('gh: try "gh workflow run promote.yml -f app=all" or "gh run list"', 'd');
}
async function approve() {
  if (ST.waiting !== 'approve') return out('nothing is waiting for approval', 'd');
  ST.waiting = null; out('✓ approved by visitor (environment infra)', 'g');
  if (await runSandbox('infra', 3, 6, false)) { complete('infra'); GIT.infra.st = 'modified'; out('✓ infrastructure updated. Check: kubectl get nodes', 'g'); chipsFor(); }
}
const HELP = ['Everything here is demo data. Nothing runs, nothing is stored, no real cluster is touched.', '',
  'navigate   ls · cd app|gitops|infra · cd .. · pwd · cat <file> · tree',
  'git        git status · git diff · git log · git add . · git commit -m "…" · git push',
  'cluster    kubectl get pods|rollouts|svc|nodes|ns|applications [-n dev|prod|-A]',
  '           kubectl logs <pod> -n <ns> · kubectl describe pod <pod> -n <ns>',
  '           kubectl argo rollouts get rollout backend-prod -n prod',
  'release    gh workflow run promote.yml -f app=all · approve · argocd app list',
  'other      hint · clear · history · whoami · missions',
  'tips       Tab completes · ↑/↓ history · chain with &&'];
function hint() {
  if (ST.busy) return out('hint: a pipeline is running. Watch the map, or try kubectl get pods -n dev meanwhile.', 'a');
  if (ST.waiting === 'promote') return out('hint: gh workflow run promote.yml -f app=all', 'a');
  if (ST.waiting === 'approve') return out('hint: approve', 'a');
  if (!done.has('ship')) return out('hint: cd ~/app && git status, then: git add . && git commit -m "hello" && git push', 'a');
  if (!done.has('infra')) return out('hint: cd ~/infra && git diff, then commit and push it', 'a');
  if (!done.has('gitops')) return out('hint: cd ~/gitops && git diff, then commit and push it', 'a');
  if (!done.has('explore')) return out('hint: kubectl get pods -n prod', 'a');
  return out('hint: you did everything. Leave a message below 👇', 'g');
}
function tree() { const walk = (p, ind) => (FS[p] || []).forEach((e) => { out(ind + e); if (e.endsWith('/') && ind.length < 4) walk(p + '/' + e.slice(0, -1), ind + '  '); }); out(cwd, 'b'); walk(cwd, '  '); }

const HEADS = ['help', 'clear', 'ls', 'cd', 'pwd', 'cat', 'tree', 'git', 'kubectl', 'k', 'argocd', 'gh', 'approve', 'hint', 'history', 'whoami', 'missions', 'terraform', 'exit', 'sudo', 'rm', 'vim', 'nano'];

async function exec1(line) {
  const a = tokenize(line); let h = a[0]; if (!h) return true;
  if (h === 'k') h = 'kubectl';
  switch (h) {
    case 'help': outLines(HELP, 'd'); return true;
    case 'clear': $('playOut').innerHTML = ''; return true;
    case 'pwd': out(cwd.replace('~', '/home/visitor')); return true;
    case 'whoami': out('visitor  (role: view · can push to the demo repos, cannot touch the cluster directly)'); return true;
    case 'history': hist.forEach((l, i) => out(`${String(i + 1).padStart(4)}  ${l}`)); return true;
    case 'missions': MISSIONS.forEach(([k, t]) => out(`${done.has(k) ? '✓' : '○'} ${t}`, done.has(k) ? 'g' : 'd')); return true;
    case 'hint': hint(); return true;
    case 'ls': { const p = resolve(a[1]); if (FS[p]) out(FS[p].join('   ')); else if (FILES[p] !== undefined || (FS[p.split('/').slice(0, -1).join('/')] || []).includes(p.split('/').pop())) out(p.split('/').pop()); else { out(`ls: ${a[1]}: No such file or directory`, 'r'); return false; } return true; }
    case 'tree': tree(); return true;
    case 'cd': { const p = resolve(a[1] || '~'); if (FS[p]) { cwd = p; ps1(); chipsFor(); return true; } out(`cd: no such directory: ${a[1]}`, 'r'); return false; }
    case 'cat': {
      if (!a[1]) { out('usage: cat <file>', 'd'); return false; }
      const p = resolve(a[1]); if (FS[p]) { out(`cat: ${a[1]}: Is a directory`, 'r'); return false; }
      const f = FILES[p]; if (f !== undefined) { outLines((typeof f === 'function' ? f() : f).split('\n')); return true; }
      const parent = p.split('/').slice(0, -1).join('/'); if ((FS[parent] || []).includes(p.split('/').pop())) { out('(not included in this demo; the real file is on GitHub)', 'd'); return true; }
      out(`cat: ${a[1]}: No such file or directory`, 'r'); return false;
    }
    case 'git': { const before = $('playOut').children.length; git(a.slice(1)); const last = $('playOut').lastChild; return !(last && $('playOut').children.length > before && last.classList.contains('r')); }
    case 'kubectl': kubectl(a.slice(1)); return true;
    case 'argocd': argocd(a.slice(1)); return true;
    case 'gh': await gh(a.slice(1)); return true;
    case 'approve': await approve(); return true;
    case 'terraform': out('In this platform Terraform runs in CI, never on a laptop: cd ~/infra, commit and push; the plan appears on the PR.', 'a'); return true;
    case 'vim': case 'nano': out('read-only demo: you cannot edit files, but each repo has a change ready. Try git diff.', 'a'); return true;
    case 'sudo': out('visitor is not in the sudoers file. This incident will be reported. 🙂', 'r'); return false;
    case 'rm': out('nice try. Read-only demo. 🙂', 'r'); return false;
    case 'exit': out('there is no exit from on-call 😄  (use the "exit → watch the demo" button)', 'a'); return true;
    default: {
      const best = suggest(h, HEADS);
      out(`zsh: command not found: ${h}` + (best ? `   did you mean "${best}"?` : '   (type help)'), 'r'); return false;
    }
  }
}
async function execLine(line) {
  out('', ''); const echo = $('playOut').lastChild; echo.className = 'o cmdl'; echo.textContent = `visitor@myeks:${cwd}$ ${line}`;
  if (line.trim()) { hist.push(line); hpos = hist.length; }
  for (const part of splitAnd(line)) { const ok = await exec1(part); if (ok === false) break; }
  chipsFor();
}
function enterSandbox(force) {
  if (mode === 'sandbox' && !force) return;
  mode = 'sandbox'; gen++; setPaused(false); userPaused = false;
  ST = { ...DEFAULT }; GIT = freshGit(); cwd = '~'; done = new Set(); renderMissions();
  document.querySelectorAll('.tab').forEach((t) => t.classList.remove('on'));
  reset('app'); $('termEv').innerHTML = ''; t0 = performance.now(); $('tl').innerHTML = '';
  caption(0, 0, 'Your turn: take over the platform', 'Type in the terminal. Push a change from app, gitops or infra and watch it travel. You are also the human gate.', ['git', 'kubernetes', 'argo'], 'SANDBOX');
  txt('clock', 'sandbox'); txt('promptCmd', './sandbox'); $('sbx').classList.add('show');
  $('playOut').innerHTML = '';
  outLines(['┌───────────────────────────────────────────────────────────┐', '│  myeks sandbox · 3 repos · a fake cluster · type "help"     │', '└───────────────────────────────────────────────────────────┘'], 'b');
  out('Everything is demo data: nothing runs and nothing you type is stored.', 'd');
  out('Start here →  cd app && git status', 'a'); ps1(); chipsFor();
}
function chipsFor() {
  const c = [];
  if (ST.waiting === 'promote') c.push('gh workflow run promote.yml -f app=all', 'kubectl get pods -n dev');
  else if (ST.waiting === 'approve') c.push('approve');
  const r = repoOf(cwd);
  if (!r) c.push('cd app', 'cd infra', 'cd gitops', 'kubectl get pods -A', 'help');
  else { const st = GIT[r].st; if (st === 'modified') c.push('git status', 'git diff', 'git add .'); if (st === 'staged') c.push('git commit -m "my first change"'); if (st === 'committed') c.push('git push'); c.push('ls', 'cd ..'); }
  c.push('kubectl argo rollouts get rollout backend-prod -n prod', 'hint');
  $('chips2').innerHTML = ''; [...new Set(c)].slice(0, 7).forEach((t) => { const b = document.createElement('button'); b.textContent = t; b.onclick = () => { if (!ST.busy || !t.startsWith('git push')) bg(execLine(t)); $('plIn').focus(); }; $('chips2').append(b); });
}
function completeTab(v) {
  const parts = v.split(' '), last = parts.pop(); let cands;
  if (!parts.length) cands = HEADS;
  else {
    const head = parts[0]; const dir = last.includes('/') ? resolve(last.split('/').slice(0, -1).join('/') || '.') : cwd; const pre = last.includes('/') ? last.split('/').slice(0, -1).join('/') + '/' : '';
    if (head === 'git' && parts.length === 1) cands = ['status', 'diff', 'log', 'add', 'commit', 'push'];
    else if ((head === 'kubectl' || head === 'k') && parts.length === 1) cands = ['get', 'describe', 'logs', 'argo'];
    else if ((head === 'kubectl' || head === 'k') && parts[1] === 'get' && parts.length === 2) cands = ['pods', 'rollouts', 'svc', 'nodes', 'ns', 'applications'];
    else if ((head === 'kubectl' || head === 'k') && ['logs', 'describe'].includes(parts[1])) cands = NSS.flatMap((n) => pods(n).map((p) => p[0]));
    else if (head === 'gh') cands = ['workflow', 'run', 'promote.yml'];
    else cands = (FS[dir] || []).map((e) => pre + e);
    if (head === 'kubectl' && parts.includes('rollout')) cands = ['backend-dev', 'backend-prod', 'frontend-dev', 'frontend-prod'];
  }
  const m = cands.filter((c) => c.startsWith(last));
  if (m.length === 1) return [...parts, m[0]].join(' ') + (m[0].endsWith('/') ? '' : ' ');
  if (m.length > 1) { out(m.join('   '), 'd'); let p = m[0]; m.forEach((x) => { while (!x.startsWith(p)) p = p.slice(0, -1); }); return [...parts, p].join(' '); }
  return v;
}
$('plIn').addEventListener('keydown', async (e) => {
  if (e.key === 'Enter') { const v = $('plIn').value; $('plIn').value = ''; await execLine(v); }
  else if (e.key === 'Tab') { e.preventDefault(); $('plIn').value = completeTab($('plIn').value); }
  else if (e.key === 'ArrowUp') { if (hpos > 0) { hpos--; $('plIn').value = hist[hpos]; } e.preventDefault(); }
  else if (e.key === 'ArrowDown') { if (hpos < hist.length - 1) { hpos++; $('plIn').value = hist[hpos]; } else { hpos = hist.length; $('plIn').value = ''; } e.preventDefault(); }
  else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); $('playOut').innerHTML = ''; }
});
$('play').addEventListener('click', () => $('plIn').focus());
function showTab(t) {
  document.querySelectorAll('.ttab').forEach((x) => x.classList.toggle('on', x.dataset.t === t));
  $('play').style.display = t === 'play' ? '' : 'none'; $('termCmd').style.display = t === 'cmd' ? '' : 'none'; $('termEv').style.display = t === 'ev' ? '' : 'none';
  $('chips2').style.display = t === 'play' ? '' : 'none'; txt('termHint', t === 'play' ? 'sandbox · Tab completes · ↑ history' : 'click ▶ play to take over the platform');
}
document.querySelectorAll('.ttab').forEach((t) => t.onclick = () => { showTab(t.dataset.t); if (t.dataset.t === 'play') { enterSandbox(); $('plIn').focus(); } });
$('sbxExit').onclick = () => select('app');

/* ---------- palette ---------- */
const PAL = ORDER.map((k) => ({ k, name: S[k].cmd, sub: S[k].name })).concat([{ k: 'sandbox', name: 'play', sub: 'take over the platform' }, { k: 'ex-frontend', name: 'explain frontend', sub: 'blue-green' }, { k: 'ex-backend', name: 'explain backend', sub: 'canary' }]);
let palSel = 0, palItems = PAL;
function palRender() { $('palList').innerHTML = ''; palItems.forEach((p, i) => { const li = document.createElement('li'); li.className = i === palSel ? 'sel' : ''; li.dataset.i = i; li.textContent = ':' + p.name; const s = document.createElement('small'); s.textContent = p.sub; li.append(s); $('palList').append(li); }); }
function palOpen() { $('pal').classList.add('show'); $('palShade').classList.add('show'); $('palIn').value = ''; palItems = PAL; palSel = 0; palRender(); $('palIn').focus(); }
function palClose() { $('pal').classList.remove('show'); $('palShade').classList.remove('show'); }
function palGo(p) { palClose(); if (!p) return; if (p.k === 'sandbox') { showTab('play'); enterSandbox(); $('plIn').focus(); } else if (p.k.startsWith('ex-')) openEx(p.k.slice(3)); else select(p.k); }
$('palIn').oninput = () => { const q = $('palIn').value.replace(/^:/, '').toLowerCase(); palItems = PAL.filter((p) => (p.name + p.sub).toLowerCase().includes(q)); palSel = 0; palRender(); };
$('palIn').onkeydown = (e) => {
  if (e.key === 'ArrowDown') { palSel = Math.min(palSel + 1, palItems.length - 1); palRender(); e.preventDefault(); }
  if (e.key === 'ArrowUp') { palSel = Math.max(palSel - 1, 0); palRender(); e.preventDefault(); }
  if (e.key === 'Enter') palGo(palItems[palSel]);
  if (e.key === 'Escape') palClose();
};
$('palList').onclick = (e) => { const li = e.target.closest('li'); if (li) palGo(palItems[+li.dataset.i]); };
$('palShade').onclick = palClose;
document.addEventListener('keydown', (e) => {
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
  if ($('pal').classList.contains('show')) return;
  if (e.key === 'Escape') { closeEx(); return; }
  if (typing || $('drawer').classList.contains('show')) return;
  if (e.key === ':') { e.preventDefault(); palOpen(); }
  const i = '12345'.indexOf(e.key); if (i >= 0) select(ORDER[i]);
  if (e.key === ' ') { e.preventDefault(); $('bPlay').click(); }
});

/* ---------- hero (sample data) ---------- */
const spk = Array.from({ length: 40 }, () => 8 + Math.random() * 10); // NOSONAR: sample sparkline before live data, not security
function drawSpark() { $('hSpark').setAttribute('points', spk.map((v, i) => `${i * 7.7},${26 - v}`).join(' ')); }
setInterval(() => { if (LIVE.on || $('hero').classList.contains('asleepHero')) return; spk.shift(); spk.push(Math.max(3, Math.min(23, spk[spk.length - 1] + (Math.random() - .5) * 5))); drawSpark(); // NOSONAR: sample animation, not security
  txt('mRps', (11 + Math.random() * 3).toFixed(1)); txt('mP95', `${10 + Math.round(Math.random() * 3)} ms`); }, 1500); // NOSONAR: sample numbers, not security
drawSpark();
document.querySelectorAll('[data-h]').forEach((b) => b.onclick = () => {
  const sleepy = b.dataset.h === 'asleep'; document.querySelectorAll('[data-h]').forEach((x) => x.classList.toggle('on', x === b));
  $('hero').classList.toggle('asleepHero', sleepy);
  txt('hState', sleepy ? 'cluster asleep 🌙' : 'cluster awake'); txt('hSince', sleepy ? 'sleeping 🌙 it goes down at 22:00 UTC to save money and wakes up in the morning · showing the last known state' : 'up since 09:50 UTC · sleeps at 22:00 UTC');
  txt('hDb', sleepy ? 'snapshot' : 'connected'); txt('hDbS', sleepy ? 'myeks-prod-20261209-2200 · restored at bring-up' : 'restored from 20261208-2212');
  txt('hFeS', sleepy ? 'last live: 2/2 pods' : '2/2 pods · live: ping'); txt('hBeS', sleepy ? 'last live: 2/2 pods' : '2/2 pods · last bake 50/50 ✓');
  ['mRps', 'mP95', 'm5xx', 'mPods'].forEach((m) => { if (sleepy) txt(m, '—'); }); if (!sleepy) { txt('m5xx', '0.00%'); txt('mPods', '14/14'); }
});

/* ---------- live data: /api/platform (Prometheus, fixed queries) + GitHub API ---------- */
// Sample values above stay only until real data arrives. Nothing fake is ever labelled LIVE.
const LIVE = { on: false, env: envFor(location.hostname) };
const COMMIT = 'https://github.com/Ntnick-22/eks-platform-app/commit/';
function setLabelText(el, text) { const t = [...el.childNodes].filter((n) => n.nodeType === 3).pop(); if (t) t.textContent = text; }
function setCommit(id, sha) { const a = $(id); if (!a || !sha) return; a.textContent = sha; a.href = COMMIT + sha; }
function showLive(d) {
  const v = liveView(d, LIVE.env); if (!v) return;
  const e = d.envs[LIVE.env];
  if (!LIVE.on) {
    LIVE.on = true;
    const lab = document.querySelector('#hero .hrow .label'); lab.className = 'label live';
    document.querySelector('#hero .hrow .seg').style.display = 'none';
    document.querySelectorAll('#hero .hcard .k').forEach((k) => { const t = k.textContent.trim();
      if (t.startsWith('frontend')) setLabelText(k, `frontend · ${LIVE.env}`);
      if (t.startsWith('backend')) setLabelText(k, `backend · ${LIVE.env}`);
      if (t.startsWith('metrics')) setLabelText(k, 'API traffic · last 5 min'); });
    $('mRps').nextElementSibling.textContent = 'req / min'; $('mPods').nextElementSibling.textContent = 'pods ready';
    spk.fill(0);
  }
  document.querySelector('#hero .hrow .label').textContent = v.label;
  txt('hState', 'cluster awake');
  txt('hSince', v.since);
  setCommit('hFe', v.frontendVersion); setCommit('hBe', v.backendVersion);
  txt('hFeS', v.frontendPods); txt('hBeS', v.backendPods);
  txt('mRps', v.requestsPerMin); txt('mP95', v.p95);
  txt('m5xx', v.errors); txt('mPods', v.podsTotal);
  spk.shift(); spk.push(e.requests_per_min); const top = Math.max(...spk, 1);
  $('hSpark').setAttribute('points', spk.map((v, i) => `${i * 7.7},${25 - (v / top) * 22}`).join(' '));
}
async function pollPlatform() {
  try { const r = await fetch('/api/platform', { cache: 'no-store' }); if (r.ok) { const d = await r.json(); if (d.available) showLive(d); } }
  catch { /* offline or old backend: keep the sample */ }
}
bg(pollPlatform()); setInterval(() => bg(pollPlatform()), 30000);

// Latest commit on main per public repo. Unauthenticated GitHub API: 60 calls/hour per visitor,
// so answers are kept 10 min in sessionStorage. Private repos (gitops, for now) stay a snapshot.
async function ghApi(path) {
  const key = `gh:${path}`; const hit = JSON.parse(sessionStorage.getItem(key) || 'null');
  if (hit && Date.now() - hit.at < 600000) return hit.data;
  const r = await fetch(`https://api.github.com/repos/Ntnick-22/${path}`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  const data = await r.json(); sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), data })); return data;
}
async function latestOnMain() {
  let live = 0;
  for (const a of document.querySelectorAll('.latest a')) {
    const repo = a.href.split('/')[4];
    if (repo === 'eks-platform-gitops') { a.querySelector('em').textContent = 'private · snapshot'; continue; }
    try {
      const c = await ghApi(`${repo}/commits/main`);
      const runs = (await ghApi(`${repo}/commits/${c.sha}/check-runs?per_page=100`)).check_runs || [];
      const ci = ciStatus(runs);
      a.href = c.html_url; a.querySelector('code').textContent = c.sha.slice(0, 7);
      a.querySelector('span').textContent = commitTitle(c.commit.message);
      a.querySelector('i').textContent = c.commit.committer.date.slice(0, 10); a.querySelector('em').textContent = ci;
      live++;
    } catch { /* rate limit or offline: keep the snapshot row */ }
  }
  if (live) { const lab = document.querySelector('.latest').previousElementSibling.querySelector('.label'); lab.className = 'label live'; lab.textContent = 'LIVE · GitHub API · gitops is private for now'; }
}
bg(latestOnMain());

/* ---------- leave a message: POST /api/guestbook, wall = approved public messages ---------- */
const radios = document.querySelectorAll('input[name="vis"]');
const isPrivate = () => document.querySelector('input[name="vis"]:checked').value === 'private';
radios.forEach((r) => r.onchange = () => {
  document.querySelectorAll('#choice label').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked));
  txt('fSend', isPrivate() ? 'Send to Nyein privately' : 'Post to the wall');
  txt('fFine', isPrivate() ? 'Only I can read it. Never shown on the site. No email or contact details needed.' : 'Public messages wait for approval. No flags, no tracking. Spam protection: rate limit + hidden honeypot field.');
});
$('fMsg').oninput = () => txt('fCount', `${$('fMsg').value.length} / ${MESSAGE_MAX}`);

function note(m, when, pending) {
  // visitor text: always textContent, never HTML
  const n = document.createElement('div'); n.className = pending ? 'note pending' : 'note'; n.textContent = m.message;
  const who = document.createElement('div'); who.className = 'who';
  const b = document.createElement('b'); b.textContent = `${m.name} · ${m.role}`;
  const t = document.createElement(pending ? 'i' : 'span'); t.textContent = when;
  who.append(b, t); n.append(who); return n;
}

async function showWall() {
  const messages = await loadWall(fetch);
  if (!messages) return; // no backend: keep the sample wall
  const lab = $('wall').previousElementSibling.querySelector('.label');
  lab.className = 'label live'; lab.textContent = 'LIVE';
  if (!messages.length) {
    const empty = document.createElement('div'); empty.className = 'note'; empty.textContent = 'No messages yet: be the first!';
    $('wall').replaceChildren(empty); return;
  }
  $('wall').replaceChildren(...messages.map((m) => note(m, ago(m.created_at), false)));
}
bg(showWall());

$('msgForm').onsubmit = async (e) => {
  e.preventDefault();
  const { body, error } = messageBody({ name: $('fName').value, role: $('fRole').value, message: $('fMsg').value, isPrivate: isPrivate(), website: $('fHp').value });
  if (error) { toast('✕ Not sent', error, true); return; }
  $('fSend').disabled = true;
  try {
    const r = await sendMessage(fetch, body);
    toast(r.title, r.text, !r.ok);
    if (!r.ok) return;
    if (body.public) $('wall').prepend(note(body, '⏳ waiting for approval', true)); // only on this visitor's screen
    $('msgForm').reset(); txt('fCount', `0 / ${MESSAGE_MAX}`); radios[0].dispatchEvent(new Event('change'));
  } finally { $('fSend').disabled = false; }
};

/* =================== explainers (from v2) =================== */
let exGen = 0;
const exSleep = async (ms, my) => { await new Promise((r) => setTimeout(r, ms * 1.3 / speed)); if (my !== exGen) throw 'closed'; };
const EX = {
  frontend: {
    eyebrow: '// frontend · argo rollouts · blue-green with ping-pong',
    title: 'Blue-green: all at once, never half',
    why: 'The page and its JavaScript files must come from the same version: an old pod asked for a new file answers 404 and the page goes blank. So the frontend never mixes versions. A full green set starts next to blue, is checked, and then the ALB moves everyone in one rule change.',
    steps: ['Blue is live: the ALB sends 100% to the ping Service', 'Green pods start behind the idle pong Service: 0% traffic', 'Green check: /healthz, index.html, a client route and the JS bundle, through BOTH Services', 'One ALB rule change: 100% to pong. Target group already warm and healthy', 'Blue kept 30 s for in-flight requests, then removed', 'Roles swapped: next release goes to ping. No Service is ever re-pointed while live'],
    scene: `<svg class="ex" viewBox="0 0 700 330">
      <g><rect x="20" y="135" width="120" height="60" rx="12" fill="#15243f" stroke="#22355a"/><use href="#i-amazonwebservices" x="34" y="148" width="26" height="22" fill="#FF9900"/><text class="ex-big" x="66" y="165">ALB</text><text class="ex-svgtxt" x="34" y="185" id="fxW">ping 100 · pong 0</text></g>
      <path id="fxA" d="M140 150 C 220 150, 230 80, 300 80" fill="none" stroke="#2bb3ff" stroke-width="3"/>
      <path id="fxB" d="M140 180 C 220 180, 230 250, 300 250" fill="none" stroke="#263d64" stroke-width="3"/>
      <rect x="300" y="45" width="370" height="80" rx="12" fill="#0d1830" stroke="#22355a"/><text class="ex-svgtxt" x="314" y="66">svc ping · frontend-prod</text>
      <rect x="300" y="215" width="370" height="80" rx="12" fill="#0d1830" stroke="#22355a"/><text class="ex-svgtxt" x="314" y="236">svc pong · frontend-prod-preview</text>
      <rect class="pod" id="fxP1" x="314" y="78" width="80" height="34" rx="8" fill="#2bb3ff"/><rect class="pod" id="fxP2" x="404" y="78" width="80" height="34" rx="8" fill="#2bb3ff"/>
      <rect class="pod" id="fxG1" x="314" y="248" width="80" height="34" rx="8" fill="#2fd37a" opacity="0"/><rect class="pod" id="fxG2" x="404" y="248" width="80" height="34" rx="8" fill="#2fd37a" opacity="0"/>
      <g id="fxChk" opacity="0" style="transition:opacity .4s"><rect x="500" y="248" width="160" height="34" rx="8" fill="#231f2a" stroke="#ffb020"/><text class="ex-svgtxt" x="512" y="270" style="fill:#ffb020" id="fxChkT">green check…</text></g>
      <circle r="5" fill="#2bb3ff"><animateMotion dur="1.2s" repeatCount="indefinite"><mpath href="#fxA"/></animateMotion></circle>
      <circle r="5" fill="#2fd37a" id="fxDotB" opacity="0"><animateMotion dur="1.2s" repeatCount="indefinite"><mpath href="#fxB"/></animateMotion></circle>
      <text class="ex-svgtxt" x="20" y="315">v1 = blue · v2 = green</text>
    </svg>`,
    async run(my, cap) {
      const s = (id) => document.getElementById(id);
      for (let open = true; open; open = my === exGen) { // stops once the panel is closed (exGen changes)
        s('fxA').setAttribute('stroke', BLUE); s('fxB').setAttribute('stroke', '#263d64'); s('fxDotB').setAttribute('opacity', 0);
        ['fxP1', 'fxP2'].forEach((p) => s(p).setAttribute('opacity', 1)); ['fxG1', 'fxG2'].forEach((p) => s(p).setAttribute('opacity', 0));
        s('fxChk').setAttribute('opacity', 0); s('fxW').textContent = 'ping 100 · pong 0';
        cap(0, 'Blue is live', 'All visitors reach the blue pods through the ping Service.'); await exSleep(2200, my);
        cap(1, 'Green starts, with no traffic', 'A full green set starts behind pong. Its ALB target group warms up and gets healthy.');
        s('fxG1').setAttribute('opacity', 1); await exSleep(700, my); s('fxG2').setAttribute('opacity', 1); await exSleep(1800, my);
        cap(2, 'Green check', 'A Job fetches /healthz, the page, a client route and the hashed JS file. Any failure = abort, blue stays.');
        s('fxChk').setAttribute('opacity', 1); s('fxChkT').textContent = 'green check…'; await exSleep(1800, my); s('fxChkT').textContent = 'green check ✓'; await exSleep(1000, my);
        cap(3, 'One switch', 'setWeight 100: the ALB moves 100% to pong in one rule change. Rollouts verifies it in AWS.');
        s('fxA').setAttribute('stroke', '#263d64'); s('fxB').setAttribute('stroke', GREEN); s('fxDotB').setAttribute('opacity', 1); s('fxW').textContent = 'ping 0 · pong 100';
        await exSleep(2200, my);
        cap(4, 'Blue drains, then goes', 'Blue is kept 30 s so in-flight requests finish, then scaled to 0.');
        s('fxP1').setAttribute('opacity', .25); s('fxP2').setAttribute('opacity', .25); await exSleep(1600, my);
        s('fxP1').setAttribute('opacity', 0); s('fxP2').setAttribute('opacity', 0); s('fxChk').setAttribute('opacity', 0);
        cap(5, 'Roles swap', 'pong is now live, ping is idle; the next release goes to ping. Live Services are never re-pointed: that is what removed the 503s.');
        await exSleep(3000, my);
      }
    },
  },
  backend: {
    eyebrow: '// backend · argo rollouts · canary with automatic bake',
    title: 'Canary: a little traffic first, metrics decide',
    why: 'An API can serve two versions at once, so the backend gets a canary: a small share of real requests goes to the new version while Prometheus watches it. If any check fails, the ALB sends everything back to the old version at once.',
    steps: ['One canary pod starts, 0% traffic · quick analysis (synthetic load)', 'ALB sends 20% of real requests to the canary', 'Bake 5 min: every 30 s error rate < 1%, p95 < 500 ms, 0 restarts, no alerts', '50% · pause 2 min', '100% · ping-pong roles swap', 'Old pods removed after 30 s'],
    scene: `<svg class="ex" viewBox="0 0 700 330">
      <g><rect x="20" y="135" width="120" height="60" rx="12" fill="#15243f" stroke="#22355a"/><use href="#i-amazonwebservices" x="34" y="148" width="26" height="22" fill="#FF9900"/><text class="ex-big" x="66" y="165">ALB</text></g>
      <path id="bxA" d="M140 150 C 220 150, 230 80, 300 80" fill="none" stroke="#2bb3ff" stroke-width="3"/>
      <path id="bxB" d="M140 180 C 220 180, 230 250, 300 250" fill="none" stroke="#263d64" stroke-width="1"/>
      <rect x="300" y="45" width="380" height="80" rx="12" fill="#0d1830" stroke="#22355a"/><text class="ex-svgtxt" x="314" y="66">stable · v1</text>
      <rect x="300" y="215" width="380" height="80" rx="12" fill="#0d1830" stroke="#22355a" id="bxCbox"/><text class="ex-svgtxt" x="314" y="236">canary · v2</text>
      <rect class="pod" id="bxS1" x="314" y="78" width="80" height="34" rx="8" fill="#2bb3ff"/><rect class="pod" id="bxS2" x="404" y="78" width="80" height="34" rx="8" fill="#2bb3ff"/>
      <rect class="pod" id="bxS3" x="494" y="78" width="80" height="34" rx="8" fill="#2bb3ff"/><rect class="pod" id="bxS4" x="584" y="78" width="80" height="34" rx="8" fill="#2bb3ff"/>
      <rect class="pod" id="bxC1" x="314" y="248" width="80" height="34" rx="8" fill="#2fd37a" opacity="0"/><rect class="pod" id="bxC2" x="404" y="248" width="80" height="34" rx="8" fill="#2fd37a" opacity="0"/>
      <rect class="pod" id="bxC3" x="494" y="248" width="80" height="34" rx="8" fill="#2fd37a" opacity="0"/><rect class="pod" id="bxC4" x="584" y="248" width="80" height="34" rx="8" fill="#2fd37a" opacity="0"/>
      <circle r="5" fill="#2bb3ff"><animateMotion dur="1.1s" repeatCount="indefinite"><mpath href="#bxA"/></animateMotion></circle>
      <circle r="5" fill="#2fd37a" id="bxDot" opacity="0"><animateMotion dur="1.1s" begin=".5s" repeatCount="indefinite"><mpath href="#bxB"/></animateMotion></circle>
      <rect x="20" y="300" width="660" height="14" rx="5" fill="#2bb3ff"/><rect id="bxW" x="20" y="300" width="0" height="14" rx="5" fill="#2fd37a" style="transition:width 1s"/>
      <text class="ex-svgtxt" x="20" y="232" id="bxWt">canary 0%</text>
      <g id="bxRing" opacity="0" style="transition:opacity .4s"><circle cx="80" cy="70" r="34" fill="none" stroke="#15243f" stroke-width="7"/>
        <circle id="bxRingFg" cx="80" cy="70" r="34" fill="none" stroke="#ffb020" stroke-width="7" stroke-linecap="round" stroke-dasharray="214" stroke-dashoffset="214" transform="rotate(-90 80 70)" style="transition:stroke-dashoffset .6s"/>
        <text class="ex-big" x="80" y="75" text-anchor="middle" id="bxRingT">bake</text></g>
    </svg>`,
    async run(my, cap) {
      const s = (id) => document.getElementById(id);
      const setW = (w) => { s('bxW').setAttribute('width', 660 * w / 100); s('bxWt').textContent = `canary ${w}%`; s('bxB').setAttribute('stroke-width', 1 + w / 20); s('bxB').setAttribute('stroke', w ? GREEN : '#263d64'); s('bxDot').setAttribute('opacity', w ? 1 : 0); };
      const canary = (n) => ['bxC1', 'bxC2', 'bxC3', 'bxC4'].forEach((p, i) => s(p).setAttribute('opacity', i < n ? 1 : 0));
      const stable = (n) => ['bxS1', 'bxS2', 'bxS3', 'bxS4'].forEach((p, i) => s(p).setAttribute('opacity', i < n ? 1 : .15));
      for (let open = true; open; open = my === exGen) { // stops once the panel is closed (exGen changes)
        const fail = EX.backend.failNext; EX.backend.failNext = false;
        setW(0); canary(0); stable(4); s('bxRing').setAttribute('opacity', 0); s('bxCbox').setAttribute('stroke', '#22355a'); s('bxRingFg').setAttribute('stroke', AMBER);
        ['bxC1', 'bxC2', 'bxC3', 'bxC4'].forEach((p) => s(p).setAttribute('fill', GREEN));
        cap(0, 'Canary pod, no traffic yet', 'One v2 pod starts. A synthetic-load Job calls it and a quick analysis checks the metrics before any user sees it.');
        canary(1); await exSleep(2600, my);
        cap(1, '20% of real requests', 'The ALB weights its target groups: 20% of real requests, not a pod ratio.'); setW(20); await exSleep(2000, my);
        cap(2, 'Automatic bake', 'For 5 minutes Prometheus checks every 30 s: error rate, p95 latency, restarts and firing alerts.');
        s('bxRing').setAttribute('opacity', 1);
        let failed = false;
        for (let i = 1; i <= 10; i++) {
          s('bxRingFg').setAttribute('stroke-dashoffset', 214 - 214 * i / 10); s('bxRingT').textContent = `${i * 5}/50`;
          if (fail && i === 6) {
            s('bxRingFg').setAttribute('stroke', RED); s('bxRingT').textContent = '5xx 7%'; s('bxCbox').setAttribute('stroke', RED); s('bxC1').setAttribute('fill', RED);
            cap(2, 'Check failed: abort', 'Error rate 7% > 1%. The Rollout aborts: the ALB sends 100% back to v1 at once, the canary is removed.');
            await exSleep(1800, my); setW(0); canary(0); await exSleep(2600, my); failed = true; break;
          }
          await exSleep(450, my);
        }
        if (failed) continue;
        cap(3, '50%', 'Half of the traffic, a short 2-minute pause.'); setW(50); canary(2); await exSleep(2200, my);
        cap(4, '100% · roles swap', 'Ping-pong: the ALB moves the weight; no live Service is re-pointed.'); setW(100); canary(4); await exSleep(1800, my);
        cap(5, 'Old pods removed', 'v1 is kept 30 s for in-flight requests, then scaled down.'); stable(0); await exSleep(2600, my);
      }
    },
  },
};
function openEx(kind) {
  const ex = EX[kind]; document.querySelector('.ex-cap').style.display = ''; exGen++; const my = exGen; setPaused(true);
  txt('exEyebrow', ex.eyebrow); txt('exTitle', ex.title); txt('exWhy', ex.why);
  $('exScene').innerHTML = ex.scene; $('exSteps').innerHTML = ex.steps.map((t) => `<li>${t}</li>`).join('');
  $('exRow').innerHTML = kind === 'backend' ? '<button class="btn danger" id="exFail">⚠ Simulate a bad release</button><span class="pill">next loop fails the bake</span>' : '';
  if (kind === 'backend') $('exFail').onclick = () => { EX.backend.failNext = true; $('exFail').textContent = '⚠ armed: next bake fails'; };
  const cap = (i, t, d) => { txt('exCapT', t); txt('exCapD', d); [...$('exSteps').children].forEach((li, k) => li.className = k < i ? 'ok' : k === i ? 'run' : ''); };
  $('shade').classList.add('show'); $('drawer').classList.add('show');
  ex.run(my, cap).catch((e) => { if (e !== 'closed') throw e; });
}
function closeEx() { if (!$('drawer').classList.contains('show')) return; exGen++; $('shade').classList.remove('show'); $('drawer').classList.remove('show'); if (!userPaused) setPaused(false); }
document.querySelectorAll('.clk').forEach((g) => g.addEventListener('click', () => openEx(g.dataset.ex)));
$('exClose').onclick = closeEx; $('shade').onclick = closeEx;

/* =================== full tech stack (grouped) =================== */
// [highlight key, symbol, colour, name, what it does here, info panel]
const STACK_GROUPS = [
  ['AWS', '', [
    ['amazoneks', 'amazoneks', 'FF9900', 'EKS', 'Kubernetes on Spot Graviton nodes', 'eks'],
    ['vpc', 'network', 'FF9900', 'VPC', 'private subnets · fck-nat · endpoints', 'vpc'],
    ['amazonwebservices', 'split', 'FF9900', 'ALB', 'TLS 1.3 · canary weights', 'alb'],
    ['route53', 'globe', '8C4FFF', 'Route 53 + ACM', 'DNS and the TLS certificate', 'dns'],
    ['ecr', 'docker', 'FF9900', 'ECR', 'signed, immutable images', 'ecr'],
    ['amazonrds', 'amazonrds', '6b8cff', 'RDS PostgreSQL', 'prod database', 'rds'],
    ['amazons3', 'amazons3', '6fbf3f', 'S3', 'Terraform state · logs', 's3'],
    ['secrets', 'key', 'DD344C', 'Secrets Manager + SSM', 'secrets and config', 'secrets'],
    ['iam', 'shieldid', 'DD344C', 'IAM', 'OIDC roles · Pod Identity', 'iam'],
    ['sns', 'mail', 'E7157B', 'SNS', 'alerts by email', 'am'],
  ]],
  ['IaC', '', [
    ['terraform', 'terraform', '9b6fe0', 'Terraform', '5 layers, 00 → 04', 'repo-infra'],
  ]],
  ['CI/CD', '', [
    ['githubactions', 'githubactions', '2088FF', 'GitHub Actions', 'OIDC · SHA-pinned', 'ci'],
    ['docker', 'docker', '2496ED', 'Docker', 'non-root images', 'ecr'],
    ['cosign', 'cosign', 'e8eef8', 'cosign', 'keyless image signing', 'kyverno'],
    ['trivy', 'trivy', '7f8cff', 'Trivy', 'vulnerability scanning', 'ci'],
    ['sonarqubecloud', 'sonarqubecloud', '4E9BCD', 'SonarQube Cloud', 'code quality gate', 'ci'],
  ]],
  ['Kubernetes', '', [
    ['argo', 'argo', 'EF7B4D', 'Argo CD', 'GitOps · 14 apps', 'argo'],
    ['rollouts', 'argo', 'EF7B4D', 'Argo Rollouts', 'canary + blue-green', 'argo'],
    ['helm', 'helm', '9fb3ff', 'Helm', 'charts', 'repo-gitops'],
    ['kyverno', 'kyverno', '2bb3ff', 'Kyverno', 'admission policies', 'kyverno'],
    ['eso', 'key', '2bb3ff', 'External Secrets', 'AWS secrets → cluster', 'secrets'],
  ]],
  ['Observability', '', [
    ['prometheus', 'prometheus', 'E6522C', 'Prometheus', 'metrics · canary checks', 'prom'],
    ['grafana', 'grafana', 'F46800', 'Grafana', 'dashboards', 'graf'],
    ['loki', 'loki', 'f2d45c', 'Loki', 'logs in S3', 'loki'],
    ['bell', 'bell', 'e8eef8', 'Alertmanager', 'alerts → SNS', 'am'],
  ]],
  ['App', '', [
    ['vite', 'vite', '9135FF', 'Vite + JavaScript', 'frontend, no framework', 'repo-app'],
    ['flask', 'flask', 'e8eef8', 'Flask', 'backend API', 'repo-app'],
    ['postgresql', 'postgresql', '6b8cff', 'PostgreSQL', 'database', 'rds'],
  ]],
];
$('stack').outerHTML = `<footer class="foot" id="stack">
  <div class="foot-top">
    <div><h3>myeks</h3><p>A personal platform engineering project on AWS EKS. Built to learn how production teams ship: by building it end to end, breaking it, and writing down what broke.</p></div>
    <div class="repos">${['app', 'infra', 'gitops'].map((r) => `<a href="https://github.com/Ntnick-22/eks-platform-${r}" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" fill="#e8eef8"><use href="#i-github"/></svg>${r}</a>`).join('')}</div>
  </div>
  <div class="cols">${STACK_GROUPS.map(([name, , items]) => `<div class="${name === 'AWS' ? 'aws' : ''}"><h4>${name}</h4>` +
    items.map(([k, sym, c, n, , info]) => `<a class="tech" data-k="${k}" data-info="${info}"><svg viewBox="0 0 24 24" fill="#${c}"><use href="#i-${sym}"/></svg>${n}</a>`).join('') + '</div>').join('')}</div>
  <div class="foot-line">Built by <a href="https://github.com/Ntnick-22" target="_blank" rel="noopener">Ntnick-22</a> · plain HTML, CSS and JS · numbers marked SAMPLE are demo data</div>
</footer>`;

/* =================== info panels: what each box does and keeps =================== */
const INFO = {
  s3: { eyebrow: '// amazon s3 · created once in 00_bootstrap', title: 'What lives in S3',
    why: 'S3 is the part that never sleeps. These buckets survive the nightly destroy, so the platform can rebuild itself every morning and yesterday\'s logs are still there.',
    keep: [['Terraform state', 'One state file per layer (00_bootstrap … 04_data). Versioned, encrypted, public access blocked. Locking with the S3 native lockfile: no DynamoDB table.'],
      ['Loki logs', 'Log chunks and index from every pod. Loki deletes after 7 days; an S3 lifecycle rule deletes after 10 days as a backstop.'],
      ['Not here', 'Images are in ECR. Database data is in RDS and its nightly snapshots.']],
    term: [['aws s3 ls s3://<project>-tfstate/ --recursive'], '00_bootstrap/terraform.tfstate', '01_network/terraform.tfstate', '02_eks/terraform.tfstate', '03_platform/terraform.tfstate', '04_data/terraform.tfstate'],
    facts: ['Reached through an S3 gateway VPC endpoint: no NAT traffic for logs', 'No access keys anywhere: CI uses GitHub OIDC roles, Loki uses EKS Pod Identity', 'Same secure-bucket module for both: encryption, TLS-only policy, owner-enforced ACLs'] },
  rds: { eyebrow: '// amazon rds · 04_data', title: 'The prod database',
    why: 'The backend keeps its data in PostgreSQL. Prod uses RDS; dev runs its own small Postgres inside the cluster (postgres-dev), so dev never touches prod data.',
    keep: [['App data', 'The users table the backend API reads and writes (name, email, role …). Also the guestbook messages and the game play counters.'],
      ['Credentials', 'The master password is in Secrets Manager. External Secrets copies it into a Kubernetes Secret for the backend. Never in Git.'],
      ['Backups', 'Automated backups (1 day) for point-in-time restore during the day, plus a dated snapshot every night before the destroy.']],
    term: [['aws rds describe-db-instances --query "DBInstances[0].[Engine,EngineVersion,DBInstanceClass]"'], '[ "postgres", "17.9", "db.t4g.micro" ]', ['curl -s https://eks.nt-nick.link/api/health'], '{"status":"ok","database":"connected",…}'],
    facts: ['db.t4g.micro · 20 GB gp3 · encrypted', 'Single-AZ on purpose (budget): a restart means a few minutes of downtime', 'Private subnets only; reachable from the cluster security group', 'Every morning restored from the newest snapshot (snapshot_identifier)'] },
  dns: { eyebrow: '// route 53 + acm + external-dns', title: 'How a visitor finds the site',
    why: 'The hosted zone was made by hand long ago and hosts other projects, so Terraform only looks it up and never manages it. Records and the TLS certificate are built around it.',
    keep: [['Hosted zone', 'Public, shared with other projects. Terraform reads it (data source), never changes it.'],
      ['Records', 'eks.nt-nick.link = prod, dev.eks… = dev, grafana.eks… = Grafana. external-dns creates them from the Ingress host names and removes them on destroy.'],
      ['Certificate', 'One wildcard ACM certificate, DNS-validated, persistent. The ALB controller finds it by host name, so no ARN is written in Git.']],
    term: [['dig +short eks.nt-nick.link'], '→ the ALB addresses (alias record, made by external-dns)', ['curl -sI https://eks.nt-nick.link | head -1'], 'HTTP/2 200'],
    facts: ['ALB policy ELBSecurityPolicy-TLS13-1-2-2021-06', 'Validation records stay, so the certificate never needs re-validating after a destroy'] },
  alb: { eyebrow: '// application load balancer · aws load balancer controller', title: 'One load balancer, weighted',
    why: 'The AWS Load Balancer Controller turns the Ingress objects into one shared ALB (group "myeks"). Argo Rollouts writes the canary weights straight into its rules.',
    keep: [['Rules', 'host + path → target groups. Each app has two (ping and pong), and the weights say who gets traffic.'],
      ['Targets', 'Pod IPs directly (target type ip). Readiness gates: a pod counts as ready only when the ALB itself says healthy.'],
      ['TLS', 'HTTPS only with TLS 1.3; the certificate comes from ACM.']],
    term: [['kubectl get ingress -n prod'], 'backend-prod    alb   eks.nt-nick.link', 'frontend-prod   alb   eks.nt-nick.link'],
    facts: ['Created by Kubernetes, not Terraform: the destroy removes the apps first so the controller deletes the ALB cleanly'] },
  ecr: { eyebrow: '// amazon ecr · 00_bootstrap', title: 'Images, signed and immutable',
    why: 'Every image is built once in CI and then promoted unchanged from dev to prod. The tag is the commit SHA, so every pod traces back to one commit.',
    keep: [['Repositories', 'myeks/frontend and myeks/backend. Tags are IMMUTABLE: a tag can never be overwritten.'],
      ['Signature + SBOM', 'A cosign signature and a CycloneDX SBOM attestation are stored next to each image.'],
      ['Lifecycle', 'Untagged images expire; only the newest images are kept.']],
    term: [['aws ecr describe-images --repository-name myeks/backend --query "imageDetails[0].imageTags"'], '[ "12a191c" ]'],
    facts: ['Scan on push', 'Persistent: images survive the nightly destroy, so the morning rebuild needs no new builds'] },
  secrets: { eyebrow: '// secrets manager · ssm · external secrets', title: 'Where the secrets live',
    why: 'No secret is in Git, and no pod has AWS keys. Secrets stay in AWS; External Secrets copies them into the cluster using Pod Identity.',
    keep: [['Secrets Manager', 'Prod DB password, Grafana and Argo CD GitHub OAuth secrets, the Argo CD deploy key for the gitops repo.'],
      ['SSM Parameter Store', 'The contract between Terraform layers (cluster name, VPC, subnets …) and the SNS topic for Alertmanager.'],
      ['Generated', 'The dev DB password is generated inside the cluster by External Secrets: it never exists anywhere else.']],
    term: [['aws ssm get-parameter --name /myeks/eks/cluster_name --query Parameter.Value'], '"myeks"', ['kubectl get externalsecret -n prod'], 'backend-db   SecretSynced   True'],
    facts: ['Planned: Vault with short-lived database users (ADR 0010, phase 7)'] },
  iam: { eyebrow: '// iam · oidc · pod identity · budgets', title: 'Access without keys',
    why: 'There is not one long-lived access key in this project. Humans use SSO, CI uses GitHub OIDC, pods use EKS Pod Identity.',
    keep: [['GitHub OIDC roles', 'A read-only plan role for PRs and an apply role that only the "infra" environment (with approval) can use.'],
      ['Pod Identity', 'One small role per controller: Loki, External Secrets, Kyverno, external-dns, Argo Rollouts, Alertmanager, LB controller.'],
      ['Guard rails', 'A permissions boundary on created roles, and an AWS budget alarm by email.']],
    term: [['aws sts get-caller-identity --query Arn'], '"arn:aws:sts::<acct>:assumed-role/myeks-gha-plan/GitHubActions"'],
    facts: ['Least privilege per controller instead of one big node role'] },
  vpc: { eyebrow: '// 01_network', title: 'The network',
    why: 'Nodes and the database live in private subnets. Only the ALB is public.',
    keep: [['Subnets', 'Public for the ALB and NAT, private for nodes and RDS.'], ['fck-nat', 'A small NAT instance instead of a NAT gateway: same job, a fraction of the cost.'], ['Endpoints', 'An S3 gateway endpoint keeps S3 traffic off the NAT.']],
    term: [['aws ssm get-parameters-by-path --path /myeks/network --query "Parameters[].Name"'], '[ "/myeks/network/vpc_id", "/myeks/network/private_subnet_ids", … ]'], facts: [] },
  eks: { eyebrow: '// 02_eks', title: 'The cluster',
    why: 'EKS 1.36 with one managed node group on Spot Graviton instances: ARM is cheaper, and Spot is cheaper again. Several instance types make Spot interruptions rare.',
    keep: [['Nodes', 't4g.large · m6g.large · m7g.large, Spot, at least 2.'], ['Namespaces', 'dev, prod, argocd, argo-rollouts, kyverno, monitoring, external-secrets …'], ['Safety', 'PodDisruptionBudgets and topology spread keep apps up while nodes are replaced.']],
    term: [['kubectl get nodes -L node.kubernetes.io/instance-type'], 'ip-10-20-22-7     Ready   t4g.large', 'ip-10-20-23-160   Ready   m6g.large'], facts: ['Destroyed every night at 22:00 UTC, rebuilt from code in the morning'] },
  argo: { eyebrow: '// argo cd + argo rollouts · installed by 03_platform', title: 'GitOps: the cluster pulls',
    why: 'Terraform installs Argo CD and one root app. From then on Argo CD reads the gitops repo and creates everything else: 14 Applications.',
    keep: [['Root app', 'app-of-apps: apps/ in the gitops repo. A new file there = a new app in the cluster.'], ['Argo Rollouts', 'Canary for the backend (bake on metrics), blue-green for the frontend, both with ping-pong Services.'], ['Access', 'Deploy key (read-only) from Secrets Manager; UI login with GitHub.']],
    term: [['kubectl get applications -n argocd'], '14 apps   Synced   Healthy'], facts: ['Checks Git every 3 minutes', 'Nothing outside the cluster can push into it'] },
  kyverno: { eyebrow: '// kyverno · cosign', title: 'Policies at the door',
    why: 'Every pod is checked before it starts. The same policies also run in the gitops CI, so a bad change fails before merge.',
    keep: [['Policies', 'verify-image-signatures · restrict-image-registries · disallow-latest-tag · require-non-root · require-resources (+ one exception for upstream dev images).'], ['Signatures', 'cosign keyless: the identity is the GitHub workflow that built the image.'], ['Reports', 'Policy reports record every pass and fail.']],
    term: [['kubectl get clusterpolicy'], 'verify-image-signatures   Audit → Enforce on 2026-12-15'], facts: [] },
  prom: { eyebrow: '// kube-prometheus-stack', title: 'Metrics, and the canary judge',
    why: 'Prometheus scrapes the cluster and the backend /metrics. Argo Rollouts asks it during every canary bake: the metrics decide, not a person.',
    keep: [['Keeps', '24 hours (max 8 GB) on a 10 Gi volume.'], ['Sources', 'Backend /metrics, kube-state-metrics, node-exporter.'], ['Used by', 'Canary analysis, Grafana, alert rules.']],
    term: [['sum(rate(http_requests_total{status=~"5.."}[1m]))'], '0'], facts: [] },
  graf: { eyebrow: '// grafana · grafana.eks.nt-nick.link', title: 'Dashboards as code',
    why: 'Grafana shows metrics and logs side by side. Dashboards are YAML in the gitops repo, so they are rebuilt every morning too.',
    keep: [['Login', 'GitHub OAuth, only my account.'], ['Data sources', 'Prometheus and Loki.'], ['Dashboards', 'platform/dashboards/backend.yaml'] ], term: [['curl -sI https://grafana.eks.nt-nick.link/login | head -1'], 'HTTP/2 200'], facts: ['Memory raised to 768Mi after an OOMKill (2026-12-09)'] },
  loki: { eyebrow: '// loki + grafana alloy', title: 'Logs that outlive the cluster',
    why: 'Alloy reads every pod\'s logs on each node and ships them to Loki. Loki stores them in S3, so logs survive the nightly destroy.',
    keep: [['Stored in', 'The persistent Loki S3 bucket.'], ['Kept for', '7 days (S3 backstop: 10).'], ['Access', 'Pod Identity role, no keys.']],
    term: [['{namespace="prod", app="backend"} |= "500"'], '(no lines)'], facts: [] },
  am: { eyebrow: '// alertmanager → sns', title: 'Alerts by email',
    why: 'When a rule fires, Alertmanager publishes to an SNS topic and the email arrives. The topic name comes from SSM, the access from Pod Identity.',
    keep: [['Route', 'Prometheus rule → Alertmanager → SNS → email.'], ['Later', 'The same SNS path will carry "direct to me" messages from this site.']],
    term: [['kubectl get prometheusrules -A | wc -l'], '…'], facts: ['Planned: a RolloutAborted alert'] },
  ci: { eyebrow: '// github actions', title: 'CI that never touches the cluster',
    why: 'CI gets short-lived AWS credentials through OIDC, tests, scans, builds, signs, and then only commits a new tag to the gitops repo.',
    keep: [['app repo', 'backend.yml · frontend.yml · sonar.yml · repo-checks.yml: ruff, pytest, ESLint, Vitest, Trivy, SonarQube, gitleaks, hadolint.'], ['gitops repo', 'charts.yml (render, Kyverno, rollouts lint) · promote.yml (dev → prod).'], ['infra repo', 'plan on PR · apply with approval · nightly destroy · tflint + Trivy.']],
    term: [['gh run list -L 3'], '✓ backend   main  push   2m20s', '✓ sonar     main  push   1m47s'], facts: ['Every third-party action pinned to a commit SHA', 'Dependabot keeps actions and packages up to date'] },
  'repo-app': { eyebrow: '// github.com/Ntnick-22/eks-platform-app', title: 'The app repo',
    why: 'A plain JavaScript frontend (this page) and a Flask backend. The point is not the app: it is everything around it.',
    keep: [['frontend/', 'This page: Vite + plain JavaScript modules, Vitest, served by unprivileged nginx.'], ['backend/', 'Flask + Gunicorn, PostgreSQL, /api/health, /metrics. 24 tests, 96% coverage.'], ['.github/', 'CI: test → scan → build → sign → SBOM → dev tag.']], term: [['git log --oneline -2'], '12a191c Merge pull request #20 …', 'f5833cf Merge pull request #19 …'], facts: [] },
  'repo-infra': { eyebrow: '// github.com/Ntnick-22/eks-platform-infra', title: 'The infra repo',
    why: 'All AWS in Terraform, split into five small layers that talk through SSM instead of one huge state.',
    keep: [['00_bootstrap', 'state + Loki buckets, ECR, DNS + cert, CI roles, budget, secrets. Persistent.'], ['01 → 04', 'network · eks · platform (Argo CD, controllers) · data (RDS). Rebuilt daily.'], ['modules/', 'network, eks_cluster, s3_bucket_secure, pod_identity_role, github_oidc_role …']], term: [['ls live/'], '00_bootstrap  01_network  02_eks  03_platform  04_data'], facts: ['19 accepted Trivy risks, each with a reason'] },
  'repo-gitops': { eyebrow: '// github.com/Ntnick-22/eks-platform-gitops', title: 'The gitops repo',
    why: 'The desired state of the cluster. Argo CD makes the cluster match it.',
    keep: [['apps/', 'one file per Argo CD app (monitoring, loki, kyverno …).'], ['helm-charts/', 'backend, frontend, postgres-dev, with values per environment.'], ['platform/', 'policies, dashboards, secret stores.']], term: [['git log --oneline -1'], 'b859b59 Merge pull request #40 …'], facts: [] },
  gate: { eyebrow: '// promote.yml', title: 'The only manual step',
    why: 'Dev updates by itself. Prod changes only when I run promote.yml: it opens a PR that copies the dev tags to prod.',
    keep: [['Input', 'app = all · backend · frontend'], ['Result', 'a PR in the gitops repo; merged = Argo CD syncs prod.']], term: [['gh workflow run promote.yml -f app=all'], '✓ Created workflow_dispatch event'], facts: [] },
};
const NODE_INFO = { 'n-s3': 's3', 'n-rds': 'rds', 'n-sec': 'secrets', 'n-users': 'dns', albNode: 'alb', 'n-ecr': 'ecr', 'n-argo': 'argo', 'n-ky': 'kyverno', 'n-prom': 'prom',
  'n-graf': 'graf', 'n-loki': 'loki', 'n-am': 'am', 'n-ci': 'ci', 'n-app': 'repo-app', 'n-infra': 'repo-infra', 'n-gitops': 'repo-gitops', 'n-gate': 'gate' };
function openInfo(key) {
  const x = INFO[key]; if (!x) return; exGen++; setPaused(true);
  txt('exEyebrow', x.eyebrow); txt('exTitle', x.title); txt('exWhy', x.why);
  const term = x.term.map((l) => Array.isArray(l) ? `<div class="c">${l[0]}</div>` : `<div class="n">${l}</div>`).join('');
  $('exScene').innerHTML = '<div class="kicker">what it keeps / does</div><div class="keep">' + x.keep.map(([t, d]) => `<div><b>${t}</b><span>${d}</span></div>`).join('') +
    `</div><div class="kicker">try it</div><div class="iterm">${term}</div>` + (x.facts.length ? '<div class="kicker">good to know</div>' : '');
  document.querySelector('.ex-cap').style.display = 'none'; $('exRow').innerHTML = '';
  $('exSteps').innerHTML = x.facts.map((f) => `<li class="ok">${f}</li>`).join('');
  $('shade').classList.add('show'); $('drawer').classList.add('show');
}
Object.entries(NODE_INFO).forEach(([id, key]) => { const n = $(id); n.dataset.info = key; n.addEventListener('click', (e) => { if (!e.target.closest('.clk')) openInfo(key); }); });
document.querySelectorAll('.tech[data-info]').forEach((t) => t.onclick = () => openInfo(t.dataset.info));
$('hDb').closest('.hcard').addEventListener('click', () => openInfo('rds'));

renderMissions(); GIT = freshGit(); select('app');

// The game section: the showcase pauses while someone plays
mountGame({ onStart: () => setPaused(true), onExit: () => { if (!userPaused) setPaused(false); } });
