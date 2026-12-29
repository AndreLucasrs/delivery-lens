// Thin, dependency-free git helpers. Every call goes through execFileSync
// (no shell), so paths and revisions are never interpreted by a shell.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MAX_BUFFER = 512 * 1024 * 1024;

/**
 * @param {string} repo
 * @param {string[]} args
 * @param {{ allowFail?: boolean, input?: string|Buffer, encoding?: BufferEncoding|'buffer' }} [opts]
 */
export function git(repo, args, opts = {}) {
  try {
    const out = execFileSync('git', ['-c', 'core.quotepath=off', '-C', repo, ...args], {
      maxBuffer: MAX_BUFFER,
      stdio: ['pipe', 'pipe', 'pipe'],
      input: opts.input,
      encoding: opts.encoding === 'buffer' ? undefined : (opts.encoding || 'utf8'),
    });
    return out;
  } catch (err) {
    if (opts.allowFail) return null;
    const stderr = err.stderr ? String(err.stderr).trim() : '';
    throw new Error(`git ${args.join(' ')} failed: ${stderr || err.message}`);
  }
}

export function isGitRepo(repo) {
  return git(repo, ['rev-parse', '--is-inside-work-tree'], { allowFail: true })?.trim() === 'true';
}

export function repoRoot(repo) {
  return git(repo, ['rev-parse', '--show-toplevel']).trim();
}

export function resolveRev(repo, rev) {
  const out = git(repo, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], { allowFail: true });
  return out ? out.trim() : null;
}

export function remoteUrl(repo, name = 'origin') {
  const out = git(repo, ['remote', 'get-url', name], { allowFail: true });
  if (out) return out.trim();
  const remotes = (git(repo, ['remote'], { allowFail: true }) || '').split('\n').filter(Boolean);
  if (remotes.length) return git(repo, ['remote', 'get-url', remotes[0]], { allowFail: true })?.trim() || null;
  return null;
}

export function currentBranch(repo) {
  const out = git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowFail: true });
  return out ? out.trim() : null;
}

/** Remote default branch ref (e.g. origin/main), falling back to common names. */
export function defaultBranchRef(repo) {
  const sym = git(repo, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], { allowFail: true });
  if (sym) return sym.trim().replace(/^refs\/remotes\//, '');
  for (const cand of ['origin/main', 'origin/master', 'origin/develop', 'main', 'master']) {
    if (resolveRev(repo, cand)) return cand;
  }
  return null;
}

/**
 * Pick the base: merge-base(head, default branch). When head *is* the default
 * branch (merge-base == head) fall back to head~1 so there is something to show.
 */
export function defaultBase(repo, head) {
  const ref = defaultBranchRef(repo);
  const headSha = resolveRev(repo, head);
  if (ref) {
    const mb = git(repo, ['merge-base', head, ref], { allowFail: true })?.trim();
    if (mb && mb !== headSha) return { rev: mb, reason: `merge-base(${head}, ${ref})` };
  }
  const parent = resolveRev(repo, `${head}~1`);
  if (parent) return { rev: parent, reason: `${head}~1 (no distinct merge-base with default branch)` };
  return { rev: EMPTY_TREE, reason: 'empty tree (root commit)' };
}

export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** @returns {Map<string,{status:string, oldPath?:string, similarity?:number}>} */
export function nameStatus(repo, base, head, worktree) {
  const args = ['diff', '--no-color', '--name-status', '-M', '-z', base];
  if (!worktree) args.push(head);
  const out = git(repo, args);
  const parts = out.split('\0');
  const result = new Map();
  for (let i = 0; i < parts.length; ) {
    const code = parts[i++];
    if (!code) continue;
    const letter = code[0];
    if (letter === 'R' || letter === 'C') {
      const oldPath = parts[i++];
      const newPath = parts[i++];
      result.set(newPath, { status: letter === 'R' ? 'renamed' : 'copied', oldPath, similarity: Number(code.slice(1)) || undefined });
    } else {
      const p = parts[i++];
      const map = { A: 'added', D: 'deleted', M: 'modified', T: 'typechange', U: 'unmerged' };
      result.set(p, { status: map[letter] || 'modified' });
    }
  }
  return result;
}

/** @returns {Map<string,{additions:number, deletions:number, binary:boolean}>} keyed by new path */
export function numstat(repo, base, head, worktree) {
  const args = ['diff', '--no-color', '--numstat', '-M', '-z', base];
  if (!worktree) args.push(head);
  const out = git(repo, args);
  const parts = out.split('\0');
  const result = new Map();
  for (let i = 0; i < parts.length; ) {
    const rec = parts[i++];
    if (!rec) continue;
    const [a, d, p] = rec.split('\t');
    let path = p;
    if (p === '') { i++; path = parts[i++]; } // rename: "a\td\t\0old\0new"
    const binary = a === '-' && d === '-';
    result.set(path, { additions: binary ? 0 : Number(a), deletions: binary ? 0 : Number(d), binary });
  }
  return result;
}

export function unifiedDiff(repo, base, head, worktree) {
  const args = ['diff', '--no-color', '--no-ext-diff', '-M', '--unified=3', base];
  if (!worktree) args.push(head);
  return git(repo, args);
}

export function untrackedFiles(repo) {
  return (git(repo, ['ls-files', '--others', '--exclude-standard', '-z']) || '').split('\0').filter(Boolean);
}

/** Content of a path at a revision; rev === null means the working tree. */
export function readAt(repo, rev, path) {
  if (rev === null) {
    const p = join(repo, path);
    if (!existsSync(p) || !statSync(p).isFile()) return null;
    return readFileSync(p, 'utf8');
  }
  if (rev === EMPTY_TREE) return null;
  return git(repo, ['show', `${rev}:${path}`], { allowFail: true });
}

/** All tracked file paths at a revision (null = working tree incl. untracked). */
export function listFiles(repo, rev) {
  if (rev === null) {
    const out = git(repo, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
    return out.split('\0').filter(Boolean);
  }
  if (rev === EMPTY_TREE) return [];
  return git(repo, ['ls-tree', '-r', '-z', '--name-only', rev]).split('\0').filter(Boolean);
}

/**
 * Read many blobs in one process via `git cat-file --batch`.
 * @param {string} repo @param {string|null} rev @param {string[]} paths
 * @returns {Map<string,string>}
 */
export function readMany(repo, rev, paths) {
  const result = new Map();
  if (!paths.length) return result;
  if (rev === null) {
    for (const p of paths) { const c = readAt(repo, null, p); if (c !== null) result.set(p, c); }
    return result;
  }
  const input = paths.map((p) => `${rev}:${p}`).join('\n') + '\n';
  const buf = git(repo, ['cat-file', '--batch'], { input, encoding: 'buffer' });
  let off = 0;
  for (const p of paths) {
    const nl = buf.indexOf(0x0a, off);
    if (nl < 0) break;
    const header = buf.subarray(off, nl).toString('utf8');
    off = nl + 1;
    if (header.endsWith(' missing') || header.endsWith(' ambiguous')) continue;
    const size = Number(header.split(' ')[2]);
    result.set(p, buf.subarray(off, off + size).toString('utf8'));
    off += size + 1;
  }
  return result;
}

export function commitInfo(repo, rev) {
  if (!rev || rev === EMPTY_TREE) return null;
  const out = git(repo, ['log', '-1', '--format=%H%x00%an%x00%aI%x00%s', rev], { allowFail: true });
  if (!out) return null;
  const [sha, author, date, subject] = out.trim().split('\0');
  return { sha, author, date, subject };
}

export function commitsBetween(repo, base, head) {
  if (base === EMPTY_TREE) base = null;
  const range = base ? `${base}..${head}` : head;
  const out = git(repo, ['log', '--no-merges', '--format=%h%x00%an%x00%aI%x00%s', '-n', '200', range], { allowFail: true }) || '';
  return out.split('\n').filter(Boolean).map((l) => {
    const [sha, author, date, subject] = l.split('\0');
    return { sha, author, date, subject };
  });
}
