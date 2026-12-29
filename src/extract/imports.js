// Import graph for JS/TS (+ best-effort Python, Go, Java/Kotlin, Rust and C#),
// limited to changed files and their direct neighbours (files they import and
// files that import them).
import { posix } from 'node:path';

const JS_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte'];
const JS_RE = /\.(m|c)?[jt]sx?$|\.(vue|svelte)$/;
const PY_RE = /\.py$/;
const GO_RE = /\.go$/;
const JVM_RE = /\.(java|kt)$/;
const RS_RE = /\.rs$/;
const CS_RE = /\.cs$/;
/** Max files one import may expand to (Java wildcard, C# namespace). */
const MAX_FANOUT = 20;

export function isSourceFile(p) {
  return JS_RE.test(p) || PY_RE.test(p) || GO_RE.test(p) || JVM_RE.test(p) || RS_RE.test(p) || CS_RE.test(p);
}

/** JSON with comments and trailing commas (tsconfig/jsconfig). Returns null on failure. */
export function parseJsonc(text) {
  if (typeof text !== 'string') return null;
  let out = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { out += c; if (c === '\\') { out += text[++i] ?? ''; continue; } if (c === '"') q = false; continue; }
    if (c === '"') { q = true; out += c; continue; }
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && text[i + 1] === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++; i++; continue; }
    out += c;
  }
  out = out.replace(/,(\s*[}\]])/g, '$1');
  try { return JSON.parse(out); } catch { return null; }
}

/** C# namespaces declared in a file (block or file-scoped). */
export function csNamespaces(text) {
  return [...String(text || '').matchAll(/^\s*namespace\s+([\w.]+)\s*[;{]?/gm)].map((m) => m[1]);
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
  } else if (JVM_RE.test(path)) {
    // import a.b.C; import static a.b.C.m; import a.b.*; (Kotlin: no semicolon, optional alias)
    for (const m of text.matchAll(/^\s*import\s+(?:static\s+)?([\w.]+(?:\.\*)?)\s*(?:as\s+\w+)?\s*;?\s*$/gm)) out.add(m[1]);
  } else if (RS_RE.test(path)) {
    for (const m of text.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm)) out.add(`mod:${m[1]}`);
    for (const m of text.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+((?:crate|self|super)(?:::\w+)*)(?:::\{([^}]*)\})?/gm)) {
      if (m[2]) { for (const part of m[2].split(',')) { const p = part.trim().split(/\s+as\s+/)[0].replace(/::\*$/, ''); if (p && p !== 'self') out.add(`${m[1]}::${p}`); else if (p === 'self') out.add(m[1]); } }
      else out.add(m[1]);
    }
  } else if (CS_RE.test(path)) {
    for (const m of text.matchAll(/^\s*(?:global\s+)?using\s+(?:static\s+)?(?:\w+\s*=\s*)?([\w.]+)\s*;/gm)) out.add(m[1]);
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

  // tsconfig/jsconfig: compilerOptions.baseUrl + paths, `extends` followed one level.
  const loadTs = (p, depth) => {
    const j = parseJsonc(extra.get(p));
    if (!j || typeof j !== 'object') return null;
    const dir = posix.dirname(p) === '.' ? '' : posix.dirname(p);
    let o = { baseUrl: null, paths: null, pathsDir: null };
    if (depth < 1 && j.extends) {
      for (const e of [].concat(j.extends)) {
        if (typeof e !== 'string' || !e.startsWith('.')) continue; // package configs are not read
        let ep = posix.normalize(posix.join(dir, e));
        if (!ep.endsWith('.json')) ep += '.json';
        const parent = loadTs(ep, depth + 1);
        if (parent) for (const k of Object.keys(o)) if (parent[k] !== null) o[k] = parent[k];
      }
    }
    const co = j.compilerOptions || {};
    if (typeof co.baseUrl === 'string') o.baseUrl = posix.normalize(posix.join(dir || '.', co.baseUrl));
    if (co.paths && typeof co.paths === 'object') { o.paths = co.paths; o.pathsDir = dir || '.'; }
    return o;
  };
  const tsByDir = new Map();
  const tsconfigFor = (from) => {
    let d = posix.dirname(from);
    const seen = [];
    while (true) {
      if (tsByDir.has(d)) { const r = tsByDir.get(d); for (const x of seen) tsByDir.set(x, r); return r; }
      seen.push(d);
      const root = d === '.' ? '' : `${d}/`;
      const cfg = [`${root}tsconfig.json`, `${root}jsconfig.json`].find((c) => extra.has(c));
      if (cfg) { const r = loadTs(cfg, 0); for (const x of seen) tsByDir.set(x, r); return r; }
      if (d === '.' || d === '') { for (const x of seen) tsByDir.set(x, null); return null; }
      d = posix.dirname(d);
    }
  };
  const viaTsconfig = (from, spec) => {
    const o = tsconfigFor(from);
    if (!o) return null;
    if (o.paths) {
      let best = null; let bestLen = -1; let star = '';
      for (const [pat, targets] of Object.entries(o.paths)) {
        if (!Array.isArray(targets)) continue;
        const i = pat.indexOf('*');
        if (i < 0) { if (pat === spec && pat.length + 1 > bestLen) { best = targets; bestLen = pat.length + 1; star = ''; } continue; }
        const pre = pat.slice(0, i); const suf = pat.slice(i + 1);
        if (spec.length >= pre.length + suf.length && spec.startsWith(pre) && spec.endsWith(suf) && pre.length > bestLen) { best = targets; bestLen = pre.length; star = spec.slice(pre.length, spec.length - suf.length); }
      }
      if (best) {
        const baseDir = o.baseUrl ?? o.pathsDir;
        for (const t of best) { const r = tryFile(posix.join(baseDir, String(t).replace('*', star))); if (r) return r; }
      }
    }
    if (o.baseUrl) return tryFile(posix.join(o.baseUrl, spec));
    return null;
  };

  // Java/Kotlin: fully-qualified name -> file under src/(main|test)/(java|kotlin)/
  const jvmByFqn = new Map();
  const jvmByPkg = new Map();
  for (const f of files) {
    const m = f.match(/(?:^|\/)src\/(?:main|test)\/(?:java|kotlin)\/(.+)\.(?:java|kt)$/);
    if (!m) continue;
    const fqn = m[1].replace(/\//g, '.');
    if (!jvmByFqn.has(fqn)) jvmByFqn.set(fqn, f);
    const pkg = fqn.split('.').slice(0, -1).join('.');
    if (!jvmByPkg.has(pkg)) jvmByPkg.set(pkg, []);
    jvmByPkg.get(pkg).push(f);
  }

  // C#: namespace -> files declaring it
  const csByNs = new Map();
  for (const [p, txt] of extra) {
    if (!CS_RE.test(p)) continue;
    for (const ns of csNamespaces(txt)) { if (!csByNs.has(ns)) csByNs.set(ns, []); csByNs.get(ns).push(p); }
  }
  for (const l of csByNs.values()) l.sort();

  // Rust: module path helpers
  const rsMod = (dir, name) => (fileSet.has(`${dir}${name}.rs`) ? `${dir}${name}.rs` : fileSet.has(`${dir}${name}/mod.rs`) ? `${dir}${name}/mod.rs` : null);
  /** Directory holding the children of the module defined by `file`. */
  const rsChildDir = (file) => {
    const dir = posix.dirname(file) === '.' ? '' : `${posix.dirname(file)}/`;
    const b = posix.basename(file);
    return b === 'mod.rs' || b === 'lib.rs' || b === 'main.rs' ? dir : `${dir}${b.replace(/\.rs$/, '')}/`;
  };
  const rsCrateSrc = (file) => { const i = file.lastIndexOf('src/'); return i < 0 ? '' : file.slice(0, i + 4); };
  const rsWalk = (dir, segs) => {
    // longest module prefix that exists: a::b::Item -> a/b.rs (Item is an item)
    for (let n = segs.length; n >= 1; n--) {
      const head = segs.slice(0, n - 1).join('/');
      const r = rsMod(head ? `${dir}${head}/` : dir, segs[n - 1]);
      if (r) return r;
    }
    return null;
  };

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
      const ts = viaTsconfig(from, spec);
      if (ts) return ts;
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
    if (JVM_RE.test(from)) {
      if (spec.endsWith('.*')) { const l = jvmByPkg.get(spec.slice(0, -2)); return l ? l.slice(0, MAX_FANOUT) : null; }
      // a.b.C, a.b.C.Inner, a.b.C.staticMember: drop trailing segments until a file matches
      const parts = spec.split('.');
      for (let n = parts.length; n >= 2; n--) { const f = jvmByFqn.get(parts.slice(0, n).join('.')); if (f) return f; }
      return null;
    }
    if (RS_RE.test(from)) {
      if (spec.startsWith('mod:')) return rsMod(rsChildDir(from), spec.slice(4));
      const segs = spec.split('::');
      let dir = segs[0] === 'crate' ? rsCrateSrc(from) : rsChildDir(from);
      if (segs[0] !== 'super') segs.shift(); // crate / self
      while (segs[0] === 'super') { segs.shift(); const up = posix.dirname(dir.replace(/\/$/, '')); dir = up === '.' ? '' : `${up}/`; }
      if (!segs.length) return null;
      return rsWalk(dir, segs);
    }
    if (CS_RE.test(from)) {
      const l = csByNs.get(spec);
      if (l) return l.filter((f) => f !== from).slice(0, MAX_FANOUT);
      // using static Ns.Type; / alias to a type: Ns + Type.cs
      const i = spec.lastIndexOf('.');
      if (i > 0) { const type = spec.slice(i + 1); const hit = (csByNs.get(spec.slice(0, i)) || []).find((f) => posix.basename(f) === `${type}.cs`); if (hit) return hit; }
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
  const sources = allFiles.filter((f) => isSourceFile(f) && !/(^|\/)(node_modules|vendor|dist|build|\.next|target|obj)\//.test(f));
  const manifests = allFiles.filter((f) => /(^|\/)(package\.json|go\.mod|(?:tsconfig|jsconfig)(?:\.[\w-]+)*\.json)$/.test(f) && !/node_modules\//.test(f));
  const changedSrc = changed.filter((f) => isSourceFile(f));
  const truncated = sources.length > maxScan;
  const toScan = truncated ? [...new Set(changedSrc.filter((f) => sources.includes(f)))] : sources;
  const contents = read([...new Set([...toScan, ...manifests])]);
  const extra = new Map([...manifests, ...toScan.filter((f) => CS_RE.test(f))].filter((m) => contents.has(m)).map((m) => [m, contents.get(m)]));
  const resolve = makeResolver(allFiles, extra);

  const goDirOf = (f) => (GO_RE.test(f) ? (posix.dirname(f) === '.' ? './' : posix.dirname(f) + '/') : null);
  const changedSet = new Set(changedSrc);
  const changedGoDirs = new Set(changedSrc.map(goDirOf).filter(Boolean));
  const edges = new Map();
  for (const f of toScan) {
    const text = contents.get(f);
    if (!text) continue;
    for (const spec of parseImports(f, text)) {
      const res = resolve(f, spec);
      for (const to of [].concat(res || [])) {
        if (!to || to === f) continue;
        const fromChanged = changedSet.has(f);
        const toChanged = changedSet.has(to) || changedGoDirs.has(to);
        if (fromChanged || toChanged) edges.set(`${f}\0${to}`, { from: f, to });
      }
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
