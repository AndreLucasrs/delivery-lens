// Import graph for JS/TS (+ best-effort Python and Go), limited to changed files
// and their direct neighbours (files they import and files that import them).
import { posix } from 'node:path';

const JS_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte'];
const JS_RE = /\.(m|c)?[jt]sx?$|\.(vue|svelte)$/;
const PY_RE = /\.py$/;
const GO_RE = /\.go$/;

export function isSourceFile(p) {
  return JS_RE.test(p) || PY_RE.test(p) || GO_RE.test(p);
}

/** Raw import specifiers in a source file. */
export function parseImports(path, text) {
  if (!text) return [];
  const out = new Set();
  if (JS_RE.test(path)) {
    const res = [
      /\bimport\s+(?:type\s+)?(?:[\w*{}\s,$]+\s+from\s+)?['"]([^'"]+)['"]/g,
      /\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})\s*(?:as\s+\w+\s+)?from\s+['"]([^'"]+)['"]/g,
      /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
      /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
    ];
    for (const re of res) for (const m of text.matchAll(re)) out.add(m[1]);
  } else if (PY_RE.test(path)) {
    for (const m of text.matchAll(/^\s*from\s+(\.*[\w.]*)\s+import\s+([\w*, ()]+)/gm)) {
      const mod = m[1];
      out.add(mod);
      if (/^\.+$/.test(mod) || mod.endsWith('.')) for (const n of m[2].replace(/[()]/g, '').split(',')) { const s = n.trim().split(/\s+/)[0]; if (s && s !== '*') out.add(mod + s); }
    }
    for (const m of text.matchAll(/^\s*import\s+([\w., ]+)$/gm)) for (const part of m[1].split(',')) out.add(part.trim().split(/\s+/)[0]);
  } else if (GO_RE.test(path)) {
    for (const m of text.matchAll(/^import\s*\(([\s\S]*?)\)/gm)) for (const s of m[1].matchAll(/"([^"]+)"/g)) out.add(s[1]);
    for (const m of text.matchAll(/^import\s+(?:\w+\s+)?"([^"]+)"/gm)) out.add(m[1]);
  }
  return [...out];
}

/**
 * Build a resolver over the repository file list.
 * @param {string[]} files all files at the revision
 * @param {Map<string,string>} [extra] path -> content of package.json / go.mod for workspace resolution
 */
export function makeResolver(files, extra = new Map()) {
  const fileSet = new Set(files);
  const dirs = new Set();
  for (const f of files) { let d = posix.dirname(f); while (d && d !== '.' && !dirs.has(d)) { dirs.add(d); d = posix.dirname(d); } }

  // Workspace packages: name -> dir
  const workspace = new Map();
  for (const [p, txt] of extra) {
    if (posix.basename(p) === 'package.json') {
      try { const n = JSON.parse(txt).name; if (n) workspace.set(n, posix.dirname(p) === '.' ? '' : posix.dirname(p)); } catch { /* ignore */ }
    }
  }
  // Go module paths: module -> dir
  const goModules = [];
  for (const [p, txt] of extra) {
    if (posix.basename(p) === 'go.mod') { const m = txt.match(/^module\s+(\S+)/m); if (m) goModules.push([m[1], posix.dirname(p) === '.' ? '' : posix.dirname(p)]); }
  }
  goModules.sort((a, b) => b[0].length - a[0].length);

  const tryFile = (cand) => {
    cand = posix.normalize(cand).replace(/^\.\//, '');
    if (cand.startsWith('../')) return null;
    if (fileSet.has(cand)) return cand;
    const noJs = cand.replace(/\.(m|c)?jsx?$/, '');
    for (const ext of JS_EXT) { if (fileSet.has(noJs + ext)) return noJs + ext; }
    for (const ext of JS_EXT) { if (fileSet.has(`${cand}/index${ext}`)) return `${cand}/index${ext}`; }
    return null;
  };

  const pkgEntry = (dir, sub) => {
    const root = dir ? `${dir}/` : '';
    if (sub) return tryFile(`${root}src/${sub}`) || tryFile(`${root}${sub}`);
    return tryFile(`${root}src/index`) || tryFile(`${root}index`) || tryFile(`${root}src/main`) || (fileSet.has(`${root}package.json`) ? `${root}package.json` : null);
  };

  return function resolve(from, spec) {
    if (JS_RE.test(from)) {
      if (spec.startsWith('.')) return tryFile(posix.join(posix.dirname(from), spec));
      if (spec.startsWith('@/') || spec.startsWith('~/')) {
        const rest = spec.slice(2);
        // Find the nearest ancestor that has src/<rest> or <rest>
        let d = posix.dirname(from);
        while (true) {
          const r = tryFile(posix.join(d, 'src', rest)) || tryFile(posix.join(d, rest));
          if (r) return r;
          if (d === '.' || d === '') break;
          d = posix.dirname(d);
        }
        return null;
      }
      // workspace package
      const parts = spec.split('/');
      const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
      if (workspace.has(name)) return pkgEntry(workspace.get(name), parts.slice(spec.startsWith('@') ? 2 : 1).join('/'));
      return null;
    }
    if (PY_RE.test(from)) {
      let modPath;
      if (spec.startsWith('.')) {
        const dots = spec.match(/^\.+/)[0].length;
        let d = posix.dirname(from);
        for (let i = 1; i < dots; i++) d = posix.dirname(d);
        modPath = posix.join(d, spec.slice(dots).replace(/\./g, '/'));
      } else modPath = spec.replace(/\./g, '/');
      const roots = spec.startsWith('.') ? [''] : ['', 'src/', `${from.split('/')[0]}/`];
      for (const r of roots) {
        const c = posix.normalize(r + modPath);
        if (fileSet.has(`${c}.py`)) return `${c}.py`;
        if (fileSet.has(`${c}/__init__.py`)) return `${c}/__init__.py`;
      }
      return null;
    }
    if (GO_RE.test(from)) {
      for (const [mod, dir] of goModules) {
        if (spec === mod || spec.startsWith(mod + '/')) {
          const sub = spec.slice(mod.length).replace(/^\//, '');
          const d = [dir, sub].filter(Boolean).join('/');
          if (!d) return './';
          if (dirs.has(d)) return d + '/';
        }
      }
      return null;
    }
    return null;
  };
}

/**
 * @param {{ changed: string[], allFiles: string[], read: (paths: string[]) => Map<string,string>, maxScan?: number }} opts
 * @returns {{ nodes: {id:string, changed:boolean, kind:string}[], edges: {from:string,to:string}[], scanned: number, truncated: boolean }}
 */
export function buildImportGraph({ changed, allFiles, read, maxScan = 6000, maxEdges = 3000 }) {
  const sources = allFiles.filter((f) => isSourceFile(f) && !/(^|\/)(node_modules|vendor|dist|build|\.next|target)\//.test(f));
  const manifests = allFiles.filter((f) => /(^|\/)(package\.json|go\.mod)$/.test(f) && !/node_modules\//.test(f));
  const changedSrc = changed.filter((f) => isSourceFile(f));
  const truncated = sources.length > maxScan;
  const toScan = truncated ? [...new Set(changedSrc.filter((f) => sources.includes(f)))] : sources;
  const contents = read([...new Set([...toScan, ...manifests])]);
  const resolve = makeResolver(allFiles, new Map(manifests.filter((m) => contents.has(m)).map((m) => [m, contents.get(m)])));

  const goDirOf = (f) => (GO_RE.test(f) ? (posix.dirname(f) === '.' ? './' : posix.dirname(f) + '/') : null);
  const changedSet = new Set(changedSrc);
  const changedGoDirs = new Set(changedSrc.map(goDirOf).filter(Boolean));
  const edges = new Map();
  for (const f of toScan) {
    const text = contents.get(f);
    if (!text) continue;
    for (const spec of parseImports(f, text)) {
      const to = resolve(f, spec);
      if (!to || to === f) continue;
      const fromChanged = changedSet.has(f);
      const toChanged = changedSet.has(to) || changedGoDirs.has(to);
      if (fromChanged || toChanged) edges.set(`${f}\0${to}`, { from: f, to });
    }
  }
  const allEdges = [...edges.values()].sort((a, b) => (a.from + a.to).localeCompare(b.from + b.to));
  let edgeList = allEdges;
  const edgesTruncated = edgeList.length > maxEdges;
  if (edgesTruncated) edgeList = edgeList.slice(0, maxEdges);
  const nodeIds = new Set(edgesTruncated ? [] : changedSrc);
  for (const e of edgeList) { nodeIds.add(e.from); nodeIds.add(e.to); }
  const nodes = [...nodeIds].sort().map((id) => ({
    id,
    changed: changedSet.has(id) || changedGoDirs.has(id),
    kind: id.endsWith('/') ? 'go-package' : 'file',
  }));
  return { nodes, edges: edgeList, allEdges, scanned: toScan.length, truncated: truncated || edgesTruncated, resolve };
}
