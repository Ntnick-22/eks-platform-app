// Game engine, shared by every scenario. Pure: no DOM, no timers.
// run(line) answers with "beats" the UI plays in order:
//   { t: text, c: css class, w: wait ms before it, map: [stage, status, note], obj: id,
//     end: { kind: "win" | "fail", ... }, clear: true }
import { splitAnd, suggest, tokenize } from "../shell.js";

const SLOT = /⟦(\w+)⟧/g;
const COMMON = ["help", "hint", "objectives", "clear", "ls", "cd", "pwd", "cat", "edit", "git"];

export const line = (t, c = "", w = 0) => ({ t, c, w });

export class Game {
  constructor(scenario) {
    this.sc = scenario;
    this.cwd = "~";
    this.flags = {};
    this.done = new Set();
    this.hints = 0;
    this.over = null;
    this.staged = false;
    this.commit = null; // message of the commit waiting to be pushed
    this.files = {};
    for (const [path, f] of Object.entries(scenario.files)) {
      const slots = {};
      for (const [id, s] of Object.entries(f.slots || {})) slots[id] = { ...s, value: s.value };
      this.files[path] = { ...f, slots, saved: Object.fromEntries(Object.entries(slots).map(([k, s]) => [k, s.value])) };
    }
  }

  // ---------- objectives and map ----------
  complete(id) {
    if (this.done.has(id)) return [];
    this.done.add(id);
    const o = this.sc.objectives.find((x) => x.id === id);
    return [{ obj: id, t: `★ ${o.text}`, c: "g" }];
  }

  objectiveLines() {
    return this.sc.objectives.map((o) => line(`${this.done.has(o.id) ? "✓" : "○"} ${o.text}`, this.done.has(o.id) ? "g" : "d"));
  }

  // ---------- files ----------
  repo() {
    const m = /^~\/(\w+)/.exec(this.cwd);
    return m ? m[1] : null;
  }

  // Lines of a file as they are now: slot values filled in, hidden lines left out
  render(path) {
    const f = this.files[path];
    return f.lines
      .filter((l) => !l.when || this.flags[l.when])
      .map((l) => l.t.replace(SLOT, (_, id) => f.slots[id].value));
  }

  // What the editor shows: each line, and the slots on it the player may change now
  view(path) {
    const f = this.files[path];
    return f.lines
      .filter((l) => !l.when || this.flags[l.when])
      .map((l) => {
        const ids = [...l.t.matchAll(SLOT)].map((m) => m[1]);
        const open = ids.filter((id) => !f.slots[id].lockedUntil || this.flags[f.slots[id].lockedUntil]);
        return { text: l.t, slots: open.map((id) => ({ id, value: f.slots[id].value, hint: f.slots[id].hint })) };
      });
  }

  // Save edited slot values; every slot's check runs, the file changes only if all pass
  save(path, values) {
    const f = this.files[path];
    const next = { ...Object.fromEntries(Object.entries(f.slots).map(([k, s]) => [k, s.value])), ...values };
    const errors = [];
    for (const id of Object.keys(values)) {
      const err = f.slots[id].check?.(String(values[id]).trim(), next, this);
      if (err) errors.push({ id, error: err });
    }
    if (errors.length) return { ok: false, errors };
    for (const [id, v] of Object.entries(values)) f.slots[id].value = String(v).trim();
    const beats = [line(`✓ saved ${path}`, "g")];
    if (this.sc.onSave) beats.push(...this.sc.onSave(this, path));
    return { ok: true, beats };
  }

  // Editor hint: what each editable value should be, in words. Never fills it in.
  editHints(path) {
    this.hints++;
    const f = this.files[path];
    return this.view(path).flatMap((l) => l.slots).map((s) => `${s.id}: ${f.slots[s.id].hint}`);
  }

  changed(path) {
    const f = this.files[path];
    return f.isNew || Object.entries(f.slots).some(([k, s]) => s.value !== f.saved[k]);
  }

  repoFiles(repo) {
    return Object.keys(this.files).filter((p) => this.files[p].repo === repo);
  }

  diff(path) {
    const f = this.files[path];
    const out = [line(`diff --git a/${path} b/${path}`, "b")];
    if (f.isNew && !f.committed) {
      out.push(line("new file", "a"));
      for (const l of this.render(path)) out.push(line(`+${l}`, "g"));
      return out;
    }
    for (const l of f.lines) {
      if (l.when && !this.flags[l.when]) continue;
      const ids = [...l.t.matchAll(SLOT)].map((m) => m[1]);
      if (!ids.some((id) => f.slots[id].value !== f.saved[id])) continue;
      out.push(line(`-${l.t.replace(SLOT, (_, id) => f.saved[id])}`, "r"));
      out.push(line(`+${l.t.replace(SLOT, (_, id) => f.slots[id].value)}`, "g"));
    }
    return out;
  }

  // ---------- Tab completion ----------
  // → { value: the new input, options: what else matches (shown when Tab can't decide) }
  tabComplete(input) {
    const words = input.split(" ");
    const cur = words.pop();
    const head = words.filter(Boolean);
    let pool;
    if (!head.length) pool = [...COMMON, ...(this.sc.commands || []), "exit"];
    else if (head[0] === "cd") pool = this.sc.repos;
    else if (head[0] === "edit" || head[0] === "cat") pool = (this.repo() ? this.repoFiles(this.repo()) : []).map((p) => p.split("/").pop());
    else if (head[0] === "git" && head.length === 1) pool = ["status", "diff", "add", "commit", "push", "log"];
    else pool = [];
    const hits = [...new Set(pool)].filter((w) => w.startsWith(cur)).sort((a, b) => a.localeCompare(b));
    if (!hits.length) return { value: input, options: [] };
    if (hits.length === 1) return { value: [...words, hits[0]].join(" ") + " ", options: [] };
    let common = hits[0];
    for (const h of hits) while (!h.startsWith(common)) common = common.slice(0, -1);
    return { value: [...words, common].join(" "), options: hits };
  }

  // ---------- commands ----------
  run(input) {
    if (this.over) return [line("the scenario is over: play again or pick another one", "d")];
    const out = [];
    for (const part of splitAnd(input)) {
      const beats = this.exec(tokenize(part));
      out.push(...beats);
      if (beats.some((b) => b.stop)) break;
    }
    return out;
  }

  exec(a) {
    if (!a.length) return [];
    const custom = this.sc.command?.(this, a);
    if (custom) return custom;
    const [h, ...rest] = a;
    switch (h) {
      case "help":
        return [
          line("hint · objectives · clear · ls · cd <repo> · cat <file> · edit <file>", "d"),
          line("git status · git diff · git add . · git commit -m \"…\" · git push · git log", "d"),
          ...(this.sc.help || []).map((t) => line(t, "d")),
        ];
      case "hint":
        this.hints++;
        return [line(`hint: ${this.sc.hint(this)}`, "a")];
      case "objectives":
        return this.objectiveLines();
      case "clear":
        return [{ clear: true }];
      case "pwd":
        return [line(this.cwd.replace("~", "/home/visitor"))];
      case "ls":
        return [line(this.repo() ? this.repoFiles(this.repo()).join("   ") : this.sc.repos.map((r) => `${r}/`).join("   "), "b")];
      case "cd":
        return this.cd(rest[0]);
      case "cat":
      case "edit":
        return this.fileCmd(h, rest[0]);
      case "git":
        return this.git(rest);
      default: {
        const best = suggest(h, [...COMMON, ...(this.sc.commands || [])]);
        return [{ ...line(`command not found: ${h}${best ? `   did you mean "${best}"?` : "   (type help)"}`, "r"), stop: true }];
      }
    }
  }

  cd(to) {
    if (!to || to === "~" || to === "..") {
      this.cwd = "~";
      return [];
    }
    const r = to.replace(/^~\//, "").replace(/\/$/, "");
    if (!this.sc.repos.includes(r)) return [line(`cd: no such directory: ${to}   (here: ${this.sc.repos.join(", ")})`, "r")];
    this.cwd = `~/${r}`;
    return [];
  }

  findFile(name) {
    if (!name) return null;
    const repo = this.repo();
    const all = repo ? this.repoFiles(repo) : Object.keys(this.files);
    return all.find((p) => p === name || p.endsWith(`/${name}`)) || null;
  }

  fileCmd(cmd, name) {
    const path = this.findFile(name);
    if (!path) {
      const where = this.repo() ? this.repoFiles(this.repo()).join(", ") : `cd into ${this.sc.repos.join(" / ")} first`;
      return [line(`${cmd}: ${name || "which file?"}: not found   (${where})`, "r")];
    }
    if (cmd === "cat") return this.render(path).map((l) => line(l));
    return [{ edit: path, t: `opening ${path} …`, c: "d" }];
  }

  git(a) {
    const repo = this.repo();
    if (!repo) return [line("fatal: not a git repository. cd into a repo first.", "r")];
    const files = this.repoFiles(repo).filter((p) => this.changed(p) && !this.files[p].committed);
    const sub = a[0];
    if (sub === "status") {
      if (this.commit) return [line(`Your branch is ahead of 'origin' by 1 commit.   (use "git push")`, "a")];
      if (!files.length) return [line("nothing to commit, working tree clean", "d")];
      return [
        line(this.staged ? "Changes to be committed:" : "Changes not staged for commit:", "a"),
        ...files.map((p) => line(`        ${this.files[p].isNew ? "new file" : "modified"}:   ${p}`, this.staged ? "g" : "r")),
      ];
    }
    if (sub === "diff") return files.length ? files.flatMap((p) => this.diff(p)) : [line("(no changes)", "d")];
    if (sub === "add") {
      if (!files.length) return [line("nothing to add", "d")];
      this.staged = true;
      return [];
    }
    if (sub === "commit") {
      const i = a.indexOf("-m");
      const msg = i >= 0 ? a[i + 1] : null;
      if (!msg) return [{ ...line('error: switch `m` requires a value   (git commit -m "your message")', "r"), stop: true }];
      if (!files.length) return [{ ...line("nothing to commit, working tree clean", "d"), stop: true }];
      if (!this.staged) return [{ ...line('no changes added to commit   (use "git add .")', "r"), stop: true }];
      const block = this.sc.beforeCommit?.(this, repo);
      if (block) return [{ ...line(block, "r"), stop: true }];
      for (const p of files) this.files[p].committed = true;
      this.staged = false;
      this.commit = msg;
      return [line(`[${this.sc.branch?.[repo] || "main"} ${this.sc.sha}] ${msg}`), line(` ${files.length} file${files.length > 1 ? "s" : ""} changed`, "d")];
    }
    if (sub === "push") {
      if (!this.commit) return [line("Everything up-to-date", "d")];
      const msg = this.commit;
      this.commit = null;
      // pushed files become the new base: the next edit diffs against them
      for (const p of this.repoFiles(repo)) {
        const f = this.files[p];
        f.saved = Object.fromEntries(Object.entries(f.slots).map(([k, s]) => [k, s.value]));
        f.isNew = false;
        f.committed = false;
      }
      return [line(`To github.com:Ntnick-22/eks-platform-${repo}.git`, "d"), ...this.sc.onPush(this, repo, msg)];
    }
    if (sub === "log") return (this.sc.log?.[repo] || []).map((l) => line(l, "a"));
    return [line(`git ${sub || ""}: not in this game. Try: git status · diff · add . · commit -m · push · log`, "d")];
  }
}

// CI-style lines, one after another: [["ruff check", "✓"], …] → beats with a wait before each
export function steps(list, w = 450, c = "g") {
  return list.map(([t, mark = "✓"]) => line(`  ${mark} ${t}`, mark === "✕" ? "r" : c, w));
}
export const map = (stage, status, note = "") => ({ map: [stage, status, note] });
