// Unified diff parser: splits `git diff` output into per-file hunks with line numbers.

/**
 * @typedef {{ t: '+'|'-'|' ', text: string, oldNo: number|null, newNo: number|null }} DiffLine
 * @typedef {{ header: string, oldStart: number, newStart: number, lines: DiffLine[] }} Hunk
 * @typedef {{ path: string, oldPath: string|null, binary: boolean, hunks: Hunk[] }} FileDiff
 */

function stripPrefix(p) {
  if (p === '/dev/null') return null;
  let s = p.replace(/\t$/, '');
  if (s.startsWith('"') && s.endsWith('"')) s = JSON.parse(s);
  return s.replace(/^[ab]\//, '');
}

/** @param {string} text @returns {Map<string, FileDiff>} keyed by new path (old path for deletions) */
export function parseUnifiedDiff(text) {
  const files = new Map();
  /** @type {FileDiff|null} */
  let cur = null;
  /** @type {Hunk|null} */
  let hunk = null;
  let oldNo = 0;
  let newNo = 0;
  let pendingOld = null;
  let pendingNew = null;

  const flush = () => {
    if (!cur) return;
    const key = cur.path || cur.oldPath;
    if (key) files.set(key, cur);
    cur = null;
    hunk = null;
  };

  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      flush();
      // Fallback paths from the header, refined by ---/+++/rename lines.
      const m = line.match(/^diff --git a\/(.*) b\/(.*)$/);
      pendingOld = m ? m[1] : null;
      pendingNew = m ? m[2] : null;
      cur = { path: pendingNew, oldPath: pendingOld, binary: false, hunks: [] };
      continue;
    }
    if (!cur) continue;
    if (!hunk || !/^[ +\-\\]/.test(line)) {
      if (line.startsWith('rename from ')) { cur.oldPath = line.slice(12); continue; }
      if (line.startsWith('rename to ')) { cur.path = line.slice(10); continue; }
      if (line.startsWith('--- ')) { cur.oldPath = stripPrefix(line.slice(4)); continue; }
      if (line.startsWith('+++ ')) { const p = stripPrefix(line.slice(4)); cur.path = p ?? cur.oldPath; continue; }
      if (line.startsWith('Binary files ') || line === 'GIT binary patch') { cur.binary = true; continue; }
      const hm = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
      if (hm) {
        oldNo = Number(hm[1]);
        newNo = Number(hm[2]);
        hunk = { header: line, oldStart: oldNo, newStart: newNo, lines: [] };
        cur.hunks.push(hunk);
        continue;
      }
      if (hunk && line.startsWith('@@')) continue;
      if (!hunk) continue;
    }
    if (line.startsWith('@@')) {
      const hm = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (hm) {
        oldNo = Number(hm[1]); newNo = Number(hm[2]);
        hunk = { header: line, oldStart: oldNo, newStart: newNo, lines: [] };
        cur.hunks.push(hunk);
      }
      continue;
    }
    const t = line[0];
    if (t === '+') hunk.lines.push({ t: '+', text: line.slice(1), oldNo: null, newNo: newNo++ });
    else if (t === '-') hunk.lines.push({ t: '-', text: line.slice(1), oldNo: oldNo++, newNo: null });
    else if (t === ' ') hunk.lines.push({ t: ' ', text: line.slice(1), oldNo: oldNo++, newNo: newNo++ });
    // '\' (no newline at end of file) is ignored
  }
  flush();
  return files;
}

/** Added and removed lines of a file diff. */
export function changedLines(fileDiff) {
  const added = [];
  const removed = [];
  if (!fileDiff) return { added, removed };
  for (const h of fileDiff.hunks) {
    for (const l of h.lines) {
      if (l.t === '+') added.push({ text: l.text, line: l.newNo });
      else if (l.t === '-') removed.push({ text: l.text, line: l.oldNo });
    }
  }
  return { added, removed };
}
