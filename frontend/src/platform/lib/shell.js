// Command-line parsing for the sandbox terminal: pure functions, no DOM.

// Split a command into words like a shell: spaces separate, quotes group and are removed.
// tokenize('git commit -m "new header"') → ['git', 'commit', '-m', 'new header']
export function tokenize(s) {
  const words = [];
  let cur = "";
  let quote = null;
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        words.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur) words.push(cur);
  return words;
}

// Split a line on && (outside quotes) into separate commands, quotes kept for tokenize.
// splitAnd('git add . && git commit -m "a && b"') → ['git add .', 'git commit -m "a && b"']
export function splitAnd(s) {
  const parts = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) quote = null;
      cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === "&" && s[i + 1] === "&") {
      parts.push(cur);
      cur = "";
      i++;
    } else {
      cur += ch;
    }
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

// Levenshtein distance: how many single-letter edits turn a into b ("kubeclt" → "kubectl" = 2).
export function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const swap = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + swap);
    }
  }
  return d[a.length][b.length];
}

// "did you mean …?": the closest known command, if it is at most 2 edits away, else null.
export function suggest(word, commands) {
  const [best, dist] = commands.map((c) => [c, lev(word, c)]).sort((p, q) => p[1] - q[1])[0];
  return dist <= 2 ? best : null;
}
