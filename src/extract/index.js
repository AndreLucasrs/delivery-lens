// Layer 1: deterministic extraction of "what changed" between two revisions.
import { basename } from 'node:path';
import * as G from '../git.js';
import { parseUnifiedDiff, changedLines } from './diff.js';
import { manifestFor, isLockfile, diffDeps } from './manifests.js';
import { detectRoutes, detectDb, detectInfra, detectConfig, isSensitivePath, isMigrationPath } from './systems.js';
import { buildImportGraph } from './imports.js';
import { mountsFromImporter, supportsFileRoutes } from './routes.js';
import { moduleOf, languageOf, roleOf } from './modules.js';
import { detectProvider, sanitizeRemote, webLinks, workItemRefs } from '../providers/detect.js';
import { fetchMetadata } from '../providers/index.js';
import { VERSION } from '../version.js';

const SRC = 'extracted';
const MAX_HUNK_LINES_PER_FILE = 400;
const MAX_HUNK_LINES_TOTAL = 12000;
const MAX_CONTENT_BYTES = 2 * 1024 * 1024;

/**
 * @param {{ repo: string, base?: string, head?: string, worktree?: boolean, provider?: string, fetchProvider?: boolean, exec?: any }} opts
 */
export async function extract(opts) {
  const repo = G.repoRoot(opts.repo || '.');
  const headRef = opts.head || 'HEAD';
  const headSha = G.resolveRev(repo, headRef);
  if (!headSha) throw new Error(`Cannot resolve head revision "${headRef}"`);
  let baseSha;
  let baseReason;
  if (opts.base) {
    baseSha = G.resolveRev(repo, opts.base);
    if (!baseSha) throw new Error(`Cannot resolve base revision "${opts.base}"`);
    baseReason = 'explicit';
  } else {
    const d = G.defaultBase(repo, headRef);
    baseSha = d.rev; baseReason = d.reason;
  }
  const worktree = !!opts.worktree;
  if (worktree && headSha !== G.resolveRev(repo, 'HEAD')) throw new Error('--worktree only makes sense with --head HEAD');
  const headRev = worktree ? null : headSha; // null = working tree

  const status = G.nameStatus(repo, baseSha, headSha, worktree);
  const stats = G.numstat(repo, baseSha, headSha, worktree);
  const patch = G.unifiedDiff(repo, baseSha, headSha, worktree);
  const diffs = parseUnifiedDiff(patch);

  if (worktree) {
    for (const p of G.untrackedFiles(repo)) {
      if (status.has(p)) continue;
      const content = G.readAt(repo, null, p);
      const binary = content === null || content.includes('\0');
      const lines = binary ? [] : content.split('\n');
      if (!binary && lines[lines.length - 1] === '') lines.pop();
      status.set(p, { status: 'added', untracked: true });
      stats.set(p, { additions: lines.length, deletions: 0, binary });
      if (!binary) diffs.set(p, { path: p, oldPath: null, binary: false, hunks: [{ header: `@@ -0,0 +1,${lines.length} @@`, oldStart: 0, newStart: 1, lines: lines.map((t, i) => ({ t: '+', text: t, oldNo: null, newNo: i + 1 })) }] });
    }
  }

  const files = [];
  const deps = [];
  const api = [];
  const database = [];
  const infra = [];
  const config = [];
  let hunkBudget = MAX_HUNK_LINES_TOTAL;
  const diffOut = {};

  const paths = [...status.keys()].sort();

  // Import graph on head (built first: route prefixes come from importing files)
  const changedPaths = paths.filter((p) => status.get(p).status !== 'deleted');
  const allHead = G.listFiles(repo, headRev);
  const graph = buildImportGraph({ changed: changedPaths, allFiles: allHead, read: (ps) => G.readMany(repo, headRev, ps) });
  const mountsFor = routeMounts({ repo, graph, baseSha, headRev, changed: changedPaths });

  for (const path of paths) {
    const st = status.get(path);
    const ns = stats.get(path) || { additions: 0, deletions: 0, binary: false };
    const fd = diffs.get(path) || null;
    const binary = ns.binary || !!fd?.binary;
    const oldPath = st.oldPath || path;
    const needsContent = !binary && (manifestFor(path) || isMigrationPath(path) || /\.(prisma|tf|ya?ml|json|toml|sql)$|Dockerfile|Containerfile|Jenkinsfile|\.env|models?|entit|schema/i.test(path) || /\.(py|java|kt|[jt]s|go|cs|rb)$/.test(path));
    const read = (rev, p) => {
      if (!needsContent) return null;
      const c = G.readAt(repo, rev, p);
      return c && c.length <= MAX_CONTENT_BYTES ? c : null;
    };
    const before = st.status === 'added' ? null : read(baseSha, oldPath);
    const after = st.status === 'deleted' ? null : read(headRev, path);
    const { added, removed } = changedLines(fd);
    const sys = [];

    const man = manifestFor(path);
    if (man) {
      const d = diffDeps(man.parse(before), man.parse(after));
      deps.push({ file: path, manifest: man.name, ecosystem: man.ecosystem, change: st.status, ...d, source: SRC });
      sys.push('dependencies');
    } else if (isLockfile(path)) {
      deps.push({ file: path, manifest: basename(path), ecosystem: 'lockfile', change: st.status, lockfile: true, added: [], removed: [], changed: [], source: SRC });
      sys.push('dependencies');
    }
    const mounts = mountsFor(path, oldPath);
    for (const r of detectRoutes(path, st.status, added, removed, { before, after, oldPath, mountsBefore: mounts.before, mountsAfter: mounts.after })) { api.push({ ...r, source: SRC }); if (!sys.includes('api')) sys.push('api'); }
    const db = !binary && detectDb(path, st.status, before, after, added, removed);
    if (db) { database.push({ ...db, source: SRC }); sys.push('database'); }
    const inf = !binary && detectInfra(path, st.status, before, after);
    if (inf) { infra.push({ ...inf, source: SRC }); sys.push(inf.kind === 'ci' ? 'ci' : 'infra'); }
    const cfg = !inf && !man && detectConfig(path, st.status, before, after);
    if (cfg) { config.push({ ...cfg, source: SRC }); sys.push('config'); }

    const sensitive = isSensitivePath(path);
    files.push({
      path, oldPath: st.oldPath || null, status: st.status, similarity: st.similarity ?? null,
      additions: ns.additions, deletions: ns.deletions, binary, untracked: !!st.untracked,
      module: moduleOf(path), language: languageOf(path), role: roleOf(path), systems: sys, sensitive, source: SRC,
    });

    if (fd && !binary && !sensitive && hunkBudget > 0) {
      let count = 0;
      const hunks = [];
      let truncated = false;
      for (const h of fd.hunks) {
        if (count >= MAX_HUNK_LINES_PER_FILE || hunkBudget <= 0) { truncated = true; break; }
        const take = Math.min(h.lines.length, MAX_HUNK_LINES_PER_FILE - count, hunkBudget);
        hunks.push({ header: h.header, lines: h.lines.slice(0, take).map((l) => [l.t, l.oldNo, l.newNo, l.text.length > 400 ? l.text.slice(0, 400) + '…' : l.text]) });
        if (take < h.lines.length) truncated = true;
        count += take; hunkBudget -= take;
      }
      diffOut[path] = { hunks, truncated };
    } else if (sensitive) {
      diffOut[path] = { hunks: [], truncated: false, omitted: 'sensitive' };
    }
  }

  // Modules
  const modMap = new Map();
  for (const f of files) {
    const m = modMap.get(f.module) || { name: f.module, files: 0, additions: 0, deletions: 0, statuses: {}, languages: {}, systems: [], source: SRC };
    m.files++; m.additions += f.additions; m.deletions += f.deletions;
    m.statuses[f.status] = (m.statuses[f.status] || 0) + 1;
    m.languages[f.language] = (m.languages[f.language] || 0) + 1;
    for (const s of f.systems) if (!m.systems.includes(s)) m.systems.push(s);
    modMap.set(f.module, m);
  }
  const modules = [...modMap.values()].sort((a, b) => (b.additions + b.deletions) - (a.additions + a.deletions) || a.name.localeCompare(b.name));

  const moduleEdges = new Map();
  for (const e of graph.allEdges) {
    const a = moduleOf(e.from);
    const b = moduleOf(e.to);
    if (a === b) continue;
    const k = `${a}\0${b}`;
    moduleEdges.set(k, { from: a, to: b, count: (moduleEdges.get(k)?.count || 0) + 1 });
  }
  const changedModules = new Set(files.map((f) => f.module));
  const graphModules = new Set([...changedModules]);
  for (const e of graph.allEdges) { graphModules.add(moduleOf(e.from)); graphModules.add(moduleOf(e.to)); }

  // Repo / provider
  const remote = sanitizeRemote(G.remoteUrl(repo));
  const pinfo = detectProvider(remote, opts.provider);
  let providerMeta = null;
  if (opts.fetchProvider !== false && opts.provider !== 'none') {
    let branch = /^[\w./-]+$/.test(headRef) && headRef !== 'HEAD' && !/^[0-9a-f]{7,40}$/.test(headRef) ? headRef.replace(/^origin\//, '') : G.currentBranch(repo);
    providerMeta = await fetchMetadata(pinfo, { repo, branch, exec: opts.exec });
  }
  const branch = G.currentBranch(repo);

  const totals = files.reduce((acc, f) => {
    acc.additions += f.additions; acc.deletions += f.deletions; acc.binary += f.binary ? 1 : 0;
    acc.byStatus[f.status] = (acc.byStatus[f.status] || 0) + 1;
    return acc;
  }, { files: files.length, additions: 0, deletions: 0, binary: 0, byStatus: {} });

  return {
    schemaVersion: '1',
    tool: { name: 'delivery-lens', version: VERSION },
    repo: { name: pinfo.repo || basename(repo), remote, provider: pinfo.provider, host: pinfo.host, owner: pinfo.owner, project: pinfo.project || null, links: webLinks(pinfo, baseSha, headSha), branch },
    range: {
      base: baseSha, baseRef: opts.base || null, baseReason, head: worktree ? 'WORKTREE' : headSha, headRef, worktree,
      baseCommit: G.commitInfo(repo, baseSha), headCommit: G.commitInfo(repo, headSha),
    },
    commits: G.commitsBetween(repo, baseSha, headSha),
    workItemRefs: workItemRefs([branch || '', ...G.commitsBetween(repo, baseSha, headSha).map((c) => c.subject)].join('\n')),
    stats: totals,
    files,
    modules,
    systems: { dependencies: deps, api, database, infra, config },
    importGraph: {
      nodes: graph.nodes.map((n) => ({ ...n, module: moduleOf(n.id) })),
      edges: graph.edges,
      modules: [...graphModules].sort().map((name) => ({ name, changed: changedModules.has(name) })),
      moduleEdges: [...moduleEdges.values()].sort((a, b) => (a.from + a.to).localeCompare(b.from + b.to)),
      scanned: graph.scanned, truncated: graph.truncated, source: SRC,
    },
    diffs: diffOut,
    provider: providerMeta ? { ...providerMeta, source: 'provider' } : null,
  };
}

/**
 * Router prefixes applied to changed files by the files that import them
 * (one level: `app.use('/api', router)`, `include_router(r, prefix=...)`).
 * Importers come from the head import graph; base mounts read the same
 * importers at the base revision.
 */
function routeMounts({ repo, graph, baseSha, headRev, changed }) {
  const targets = new Set(changed.filter((p) => supportsFileRoutes(p) && !/\.(java|kt|cs|go)$/.test(p)));
  const importers = [...new Set(graph.allEdges.filter((e) => targets.has(e.to)).map((e) => e.from))].sort();
  if (!importers.length) return () => ({ before: [], after: [] });
  const headText = G.readMany(repo, headRev, importers);
  const baseText = G.readMany(repo, baseSha, importers);
  const collect = (texts) => {
    const by = new Map();
    for (const imp of importers) {
      for (const m of mountsFromImporter(imp, texts.get(imp), graph.resolve)) {
        if (!by.has(m.file)) by.set(m.file, []);
        by.get(m.file).push({ export: m.export, prefix: m.prefix });
      }
    }
    return by;
  };
  const after = collect(headText);
  const before = collect(baseText);
  return (path, oldPath) => ({ before: before.get(oldPath) || [], after: after.get(path) || [] });
}
