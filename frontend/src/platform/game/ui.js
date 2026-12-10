// The game on the page: menu → briefing → play (map, objectives, terminal, editor) → ending.
// Drawing only; the rules are in lib/game (tested).
import { Game } from "../lib/game/engine.js";
import { byId, SCENARIOS } from "../lib/game/scenarios.js";
import { loadPlays, sendPlay } from "../lib/visitors.js";

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const show = (id) => ["gMenu", "gBrief", "gPlay", "gEnd"].forEach((k) => ($(k).hidden = k !== id));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Start an async job without waiting for it; a failure is logged, never silently lost.
const bg = (promise) => promise.catch((e) => console.error(e));

// Finished games per scenario: real from GET /api/plays/stats, sample numbers without a backend
const SAMPLE = { ship: 301, launch: 122, storage: 88, incident: 57 };
let counts = SAMPLE;
const COUNT_TEXT = { ship: "releases shipped", launch: "launches scaled", storage: "databases saved", incident: "incidents solved" };

let game = null;
let hooks = {};
let busy = false;
let fast = false;
let startedAt = 0;
let mapState = {};

const finished = () => new Set(JSON.parse(localStorage.getItem("game:done") || "[]"));

// ---------- menu ----------
function menu() {
  const box = $("gCards");
  box.replaceChildren();
  const done = finished();
  for (const s of SCENARIOS) {
    const b = el("button", "g-card");
    b.append(el("span", "g-ic", s.icon), el("span", "g-role", s.role), el("b", "", s.title),
      el("span", "g-meta", `~${s.minutes} min${done.has(s.id) ? " · ✓ done" : ""}`),
      el("span", "g-count", `${counts[s.id] ?? 0} ${COUNT_TEXT[s.id]}`));
    b.onclick = () => brief(s.id);
    box.append(b);
  }
  show("gMenu");
}

// ---------- briefing ----------
function brief(id) {
  const s = byId(id);
  $("gTicketId").textContent = `${s.ticket.id} · from: ${s.ticket.from}`;
  $("gTicketRole").textContent = `${s.icon} ${s.role}: ${s.title}`;
  $("gTicketText").textContent = s.ticket.text;
  const ol = $("gTicketObj");
  ol.replaceChildren(...s.objectives.map((o) => el("li", "", o.text)));
  $("gStart").onclick = () => bg(start(id));
  show("gBrief");
}

// ---------- play ----------
async function start(id) {
  game = new Game(byId(id));
  mapState = {};
  startedAt = Date.now();
  hooks.onStart?.();
  bg(sendPlay(fetch, id, "started"));
  $("gHint").hidden = $("gSkip").hidden = false;
  $("gOut").replaceChildren();
  $("gTitle").textContent = `${game.sc.icon} ${game.sc.title}`;
  drawMap();
  drawObjectives();
  show("gPlay");
  out(`${game.sc.ticket.id}: ${game.sc.ticket.text}`, "b");
  out('type "hint" any time · "help" for commands', "d");
  if (game.sc.intro) await playBeats(game.sc.intro);
  prompt();
  $("gIn").focus();
}

function prompt() {
  $("gPs1").textContent = `${game.sc.role.toLowerCase().replace(/ /g, "-")}@myeks:${game.cwd}$`;
}

function out(text, cls = "") {
  const o = $("gOut");
  o.append(el("div", `o ${cls}`, text));
  o.scrollTop = o.scrollHeight;
}

async function playBeats(beats) {
  busy = true;
  $("gIn").disabled = true;
  for (const b of beats) {
    if (b.w && !fast) await sleep(b.w);
    if (b.clear) $("gOut").replaceChildren();
    if (b.map) {
      mapState[b.map[0]] = { status: b.map[1], note: b.map[2] };
      drawMap();
    }
    if (b.obj) drawObjectives();
    if (b.t) out(b.t, b.c);
    if (b.edit) openEditor(b.edit);
    if (b.end) {
      end(!b.fail);
      break;
    }
  }
  fast = false;
  busy = false;
  $("gIn").disabled = !!game?.over; // the game is over: the terminal stays readable, not typeable
  // keep the keyboard in the editor while it is open
  if (game && !game.over && $("gEd").hidden) $("gIn").focus();
}

async function submit(cmd) {
  if (busy || !game || game.over) return;
  out(`${$("gPs1").textContent} ${cmd}`, "cmdl");
  if (cmd.trim() === "exit") return exit();
  await playBeats(game.run(cmd));
  prompt();
}

// Mini map: every stage of this scenario, "you are here" on the active one
function drawMap() {
  const box = $("gMap");
  box.replaceChildren();
  const stages = game.sc.map;
  let here = stages.findIndex(([id]) => ["run", "fail"].includes(mapState[id]?.status));
  if (here < 0) here = stages.findIndex(([id]) => mapState[id]?.status !== "ok");
  stages.forEach(([id, label, icon], i) => {
    const st = mapState[id]?.status || "todo";
    const node = el("div", `g-st ${st}${i === here ? " here" : ""}`);
    if (i === here) node.append(el("span", "g-pin", "📍 you are here"));
    node.append(el("span", "g-sti", st === "ok" ? "✓" : st === "fail" ? "✕" : icon), el("span", "g-stl", label));
    if (mapState[id]?.note) node.append(el("span", "g-stn", mapState[id].note));
    box.append(node);
    if (i < stages.length - 1) box.append(el("span", `g-arrow ${st === "ok" ? "ok" : ""}`, "→"));
  });
}

function drawObjectives() {
  const ul = $("gObj");
  ul.replaceChildren(...game.sc.objectives.map((o) => el("li", game.done.has(o.id) ? "done" : "", `${game.done.has(o.id) ? "✓" : "○"} ${o.text}`)));
  $("gHints").textContent = `hints used: ${game.hints}`;
}

// ---------- editor ----------
function openEditor(path) {
  $("gEdPath").textContent = path;
  const body = $("gEdBody");
  body.replaceChildren();
  game.view(path).forEach((l, i) => {
    const row = el("div", `g-ln${l.slots.length ? " edit" : ""}`);
    row.append(el("span", "g-no", String(i + 1)));
    const code = el("span", "g-code");
    const open = new Map(l.slots.map((s) => [s.id, s]));
    for (const part of l.text.split(/(⟦\w+⟧)/)) {
      const m = /^⟦(\w+)⟧$/.exec(part);
      if (!m) code.append(document.createTextNode(part));
      else if (open.has(m[1])) {
        const s = open.get(m[1]);
        const inp = el("input", "g-slot");
        inp.value = s.value;
        inp.dataset.slot = s.id;
        inp.size = Math.max(6, s.value.length + 2);
        inp.setAttribute("aria-label", s.id);
        inp.oninput = () => (inp.size = Math.max(6, inp.value.length + 2));
        inp.onkeydown = (e) => {
          if (e.key === "Enter") bg(save(path)); // no "return false": that would cancel every other key
        };
        code.append(inp);
      } else code.append(document.createTextNode(game.files[path].slots[m[1]].value));
    }
    row.append(code);
    body.append(row);
  });
  $("gEdErr").replaceChildren();
  $("gEdSave").onclick = () => bg(save(path));
  $("gEdHint").replaceChildren();
  $("gEdShow").onclick = () => {
    $("gEdHint").replaceChildren(...game.editHints(path).map((h) => el("div", "", `💡 ${h}`)));
    drawObjectives();
  };
  $("gEd").hidden = false;
  const first = body.querySelector(".g-slot");
  first?.focus();
  first?.select();
}

async function save(path) {
  const values = {};
  $("gEdBody").querySelectorAll(".g-slot").forEach((i) => (values[i.dataset.slot] = i.value));
  const r = game.save(path, values);
  const err = $("gEdErr");
  err.replaceChildren();
  $("gEdBody").querySelectorAll(".g-slot").forEach((i) => i.classList.remove("bad"));
  if (!r.ok) {
    for (const e of r.errors) {
      err.append(el("div", "", `✕ ${e.error}`));
      $("gEdBody").querySelector(`[data-slot="${e.id}"]`)?.classList.add("bad");
    }
    return;
  }
  closeEditor();
  await playBeats(r.beats);
  out('next: git add . && git commit -m "…" && git push   (or git diff to check)', "d");
}

function closeEditor() {
  $("gEd").hidden = true;
  $("gIn").focus();
}

// ---------- ending ----------
function end(win) {
  game.over = win ? "win" : "fail";
  const s = game.sc;
  const e = win ? s.win : s.lose;
  const secs = Math.round((Date.now() - startedAt) / 1000);
  $("gEndCard").className = `g-endcard ${win ? "win" : "fail"}`;
  $("gEndTitle").textContent = `${win ? s.icon : "💥"} ${e.title}`;
  $("gEndText").textContent = e.text;
  $("gEndReal").textContent = e.real;
  $("gEndStats").textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")} · hints ${game.hints} · ${game.done.size}/${s.objectives.length} objectives`;
  $("gRetry").hidden = win;
  $("gIn").disabled = true;
  $("gHint").hidden = $("gSkip").hidden = true;
  $("gRetry").onclick = () => bg(start(s.id));
  bg(sendPlay(fetch, s.id, win ? "finished" : "failed"));
  if (win) {
    const d = finished();
    d.add(s.id);
    localStorage.setItem("game:done", JSON.stringify([...d]));
  }
  // the terminal stays on screen (read the last output); the card appears below it
  $("gEnd").hidden = false;
  $("gEnd").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function exit() {
  game = null;
  busy = false;
  closeEditor();
  hooks.onExit?.();
  menu();
}

export function mountGame(h = {}) {
  hooks = h;
  $("gIn").addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      e.preventDefault(); // Tab completes the command, it does not move focus
      if (!game || busy) return;
      const r = game.tabComplete($("gIn").value);
      $("gIn").value = r.value;
      if (r.options.length) out(r.options.join("   "), "d");
      return;
    }
    if (e.key !== "Enter") return;
    const v = $("gIn").value;
    $("gIn").value = "";
    bg(submit(v));
  });
  $("gHint").onclick = () => bg(submit("hint"));
  $("gSkip").onclick = () => (fast = true);
  $("gExit").onclick = exit;
  $("gBack").onclick = menu;
  $("gAnother").onclick = exit;
  $("gEdCancel").onclick = closeEditor;
  menu();
  bg(
    loadPlays(fetch).then((real) => {
      if (!real) return; // no backend: keep the sample numbers
      counts = real;
      $("gCountNote").textContent = "counters: real finished games";
      if (!$("gMenu").hidden) menu();
    }),
  );
}
