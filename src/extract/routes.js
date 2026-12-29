// File-level route extraction: multi-line decorators/annotations and router
// prefixes (Express/Fastify mounts, NestJS controllers, FastAPI/Flask routers,
// Spring and ASP.NET class-level mappings, Go/minimal-API groups).
//
// Everything is static: a route whose path or prefix is computed at runtime
// (variables, loops, string building, config) is not resolved.

const JS_RE = /\.(m|c)?[jt]sx?$/;
const PY_RE = /\.py$/;
const JVM_RE = /\.(java|kt)$/;
const CS_RE = /\.cs$/;
const GO_RE = /\.go$/;

export function supportsFileRoutes(path) {
  return JS_RE.test(path) || PY_RE.test(path) || JVM_RE.test(path) || CS_RE.test(path) || GO_RE.test(path);
}

/** Join route segments into one path with a single leading slash. */
export function joinRoute(...parts) {
  const segs = parts.filter((p) => p !== null && p !== undefined).flatMap((p) => String(p).split('/')).filter(Boolean);
  return '/' + segs.join('/');
}

/** Blank out whole-line comments, keeping offsets (so line numbers stay right). */
function maskComments(text, path) {
  const re = PY_RE.test(path) ? /^[ \t]*#.*$/gm : /^[ \t]*(?:\/\/|\/\*|\*).*$/gm;
  return text.replace(re, (m) => ' '.repeat(m.length));
}

function lineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return (idx) => {
    let lo = 0; let hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= idx) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
}

/** Arguments of a call whose "(" is at `open`, respecting nesting and strings. */
export function callArgs(text, open) {
  let depth = 0; let q = null;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '\\') { i++; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') { depth--; if (depth === 0) return { args: text.slice(open + 1, i), end: i }; }
  }
  return { args: text.slice(open + 1), end: text.length - 1 };
}

/** Split top-level comma-separated arguments. */
export function splitArgs(s) {
  const out = []; let depth = 0; let q = null; let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === '\\') { cur += s[++i] ?? ''; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; cur += c; continue; }
    if (c === '(' || c === '[' || c === '{' || c === '<') depth++;
    if (c === ')' || c === ']' || c === '}' || c === '>') depth--;
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Value of a plain string literal ('x', "x", `x` without ${}, r"x", f"x" without {}). */
function strVal(s) {
  const m = String(s || '').match(/^\s*[rRbBuUfF]?(['"`])([^'"`]*)\1\s*$/);
  if (!m) return null;
  if (m[1] === '`' && m[2].includes('${')) return null;
  return m[2];
}

/** First keyword argument `name = "x"` / `name: "x"` in an argument string. */
function kwStr(args, names) {
  const re = new RegExp(`(?:^|[\\s,({])(?:${names})\\s*[=:]\\s*[rRfF]?(['"\`])([^'"\`]*)\\1`);
  const m = args.match(re);
  return m ? m[2] : null;
}

const HTTP_JS = 'get|post|put|patch|delete|options|head|all';

/**
 * Routes declared in one file.
 * @param {string} path
 * @param {string} text
 * @param {{ mounts?: { export: string, prefix: string }[] }} [opts] prefixes applied by importing files
 * @returns {{ routes: {method:string,path:string,framework:string,line:number,endLine:number}[], mounts: {method:string,path:string,framework:string,line:number,endLine:number}[] }}
 */
export function routesInFile(path, text, { mounts = [] } = {}) {
  if (!text || !supportsFileRoutes(path)) return { routes: [], mounts: [] };
  const src = maskComments(text, path);
  const lineOf = lineIndex(src);
  const ctx = { src, lineOf, routes: [], mountDecls: [], external: mounts };
  if (JS_RE.test(path)) { jsRoutes(ctx); nestRoutes(ctx); }
  else if (PY_RE.test(path)) pyRoutes(ctx);
  else if (JVM_RE.test(path)) classMappingRoutes(ctx, 'spring');
  else if (CS_RE.test(path)) { classMappingRoutes(ctx, 'aspnet'); minimalApiRoutes(ctx); }
  else if (GO_RE.test(path)) goRoutes(ctx);
  const seen = new Set();
  const routes = ctx.routes.filter((r) => { const k = `${r.method} ${r.path} ${r.line}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => a.line - b.line || a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
  return { routes, mounts: ctx.mountDecls.sort((a, b) => a.line - b.line || a.path.localeCompare(b.path)) };
}

/**
 * Prefix lists per router variable, from in-file mounts (parent, child, path)
 * and external mounts on the exported variable. `own` adds a router's own prefix
 * (APIRouter(prefix=...), Blueprint(url_prefix=...)), applied after the mounts.
 */
function prefixResolver(edges, rootsOf, own = new Map()) {
  const memo = new Map();
  const visit = (v, stack) => {
    if (memo.has(v)) return memo.get(v);
    if (stack.has(v)) return [''];
    stack.add(v);
    const incoming = edges.filter((e) => e.child === v);
    let base = [];
    for (const e of incoming) for (const p of visit(e.parent, stack)) base.push(joinRoute(p, e.path));
    if (!base.length) base = rootsOf(v);
    const mine = own.get(v);
    const out = [...new Set(base.map((p) => (mine ? joinRoute(p, mine) : p)))];
    stack.delete(v);
    memo.set(v, out);
    return out;
  };
  return (v) => visit(v, new Set());
}

/** Resolve which local variable an external mount targets. */
function externalRoots(ctx, defaultExportName) {
  return (v) => {
    const out = [];
    for (const m of ctx.external) {
      if (m.export === '*' || (m.export === 'default' && (defaultExportName === v || !defaultExportName)) || m.export === v) out.push(m.prefix);
    }
    return out.length ? out : [''];
  };
}

/* ------------------------------------------------------- Express & co --- */

function jsRoutes(ctx) {
  const { src, lineOf } = ctx;
  const routers = new Set(['app', 'router', 'server', 'fastify', 'api', 'route', 'r', 'instance', 'routes']);
  for (const m of src.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*(?::\s*[\w.<>]+\s*)?=\s*(?:new\s+)?(?:[\w$]+\.)?(?:Router|express|fastify|Fastify|Hono|Elysia|Koa|KoaRouter)\s*\(/g)) routers.add(m[1]);
  const defaultExport = (src.match(/\bexport\s+default\s+([\w$]+)\s*;?\s*$/m) || src.match(/\bmodule\.exports\s*=\s*([\w$]+)\s*;?\s*$/m) || [])[1] || null;

  // In-file mounts: parent.use('/p', [mw,] child) and parent.register(child, { prefix })
  const edges = [];
  for (const m of src.matchAll(/\b([\w$]+)\s*\.\s*(use|register)\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const { args, end } = callArgs(src, open);
    const parts = splitArgs(args);
    let prefix = null; let target = null;
    if (m[2] === 'use' && parts.length >= 2 && strVal(parts[0]) !== null) { prefix = strVal(parts[0]); target = parts[parts.length - 1]; }
    else if (m[2] === 'register' && parts.length >= 2) { prefix = kwStr(parts[1], 'prefix'); target = parts[0]; }
    if (prefix === null || !target) continue;
    const child = (target.match(/^([\w$]+)(?:\.routes\(\))?$/) || [])[1];
    edges.push({ parent: m[1], child: child || `\0${target}`, path: prefix, line: lineOf(m.index), endLine: lineOf(end) });
  }
  const prefixesOf = prefixResolver(edges, externalRoots(ctx, defaultExport));
  for (const e of edges) {
    for (const p of prefixesOf(e.parent)) ctx.mountDecls.push({ method: 'PREFIX', path: joinRoute(p, e.path), framework: 'express/fastify', line: e.line, endLine: e.endLine });
  }

  const declRe = new RegExp(`\\b([\\w$]+)\\s*\\.\\s*(${HTTP_JS})\\s*(?:<[^>]*>)?\\s*\\(\\s*(['"\`])([^'"\`]+)\\3`, 'g');
  for (const m of src.matchAll(declRe)) {
    if (!routers.has(m[1])) continue;
    const p = m[4];
    if ((!p.startsWith('/') && p !== '*') || p.includes('${')) continue;
    for (const pre of prefixesOf(m[1])) ctx.routes.push({ method: m[2].toUpperCase(), path: p === '*' && !pre ? '*' : joinRoute(pre, p), framework: 'express/fastify', line: lineOf(m.index), endLine: lineOf(m.index + m[0].length) });
  }
  // fastify.route({ method: 'GET', url: '/x' }) across lines
  for (const m of src.matchAll(/\b([\w$]+)\s*\.\s*route\s*\(\s*\{/g)) {
    const open = m.index + m[0].length - 2;
    const { args, end } = callArgs(src, open);
    const method = (args.match(/method\s*:\s*\[?\s*['"]([A-Za-z]+)['"]/) || [])[1];
    const url = kwStr(args, 'url|path');
    if (!method || url === null) continue;
    for (const pre of prefixesOf(m[1])) ctx.routes.push({ method: method.toUpperCase(), path: joinRoute(pre, url), framework: 'fastify', line: lineOf(m.index), endLine: lineOf(end) });
  }
}

/* --------------------------------------------------------------- NestJS --- */

function nestRoutes(ctx) {
  const { src, lineOf } = ctx;
  const controllers = [];
  for (const m of src.matchAll(/@Controller\s*\(/g)) {
    const { args } = callArgs(src, m.index + m[0].length - 1);
    const first = splitArgs(args)[0];
    controllers.push({ at: m.index, prefix: strVal(first) ?? kwStr(args, 'path') ?? '' });
  }
  if (!controllers.length) return;
  for (const m of src.matchAll(/@(Get|Post|Put|Patch|Delete|All|Options|Head)\s*\(/g)) {
    const { args, end } = callArgs(src, m.index + m[0].length - 1);
    const first = splitArgs(args)[0];
    const sub = first === undefined ? '' : strVal(first);
    if (sub === null) continue; // computed path
    const ctl = [...controllers].reverse().find((c) => c.at < m.index);
    if (!ctl) continue;
    ctx.routes.push({ method: m[1].toUpperCase(), path: joinRoute(ctl.prefix, sub), framework: 'nestjs', line: lineOf(m.index), endLine: lineOf(end) });
  }
}

/* ------------------------------------------------------ FastAPI / Flask --- */

function pyRoutes(ctx) {
  const { src, lineOf } = ctx;
  const own = new Map();
  for (const m of src.matchAll(/^\s*(\w+)\s*(?::\s*[\w.]+\s*)?=\s*(?:[\w.]+\.)?(APIRouter|Blueprint|FastAPI|Flask)\s*\(/gm)) {
    const { args } = callArgs(src, m.index + m[0].length - 1);
    const pre = kwStr(args, m[2] === 'Blueprint' ? 'url_prefix' : 'prefix');
    if (pre) own.set(m[1], pre);
  }
  const edges = [];
  for (const m of src.matchAll(/\b(\w+)\s*\.\s*(include_router|register_blueprint)\s*\(/g)) {
    const { args, end } = callArgs(src, m.index + m[0].length - 1);
    const parts = splitArgs(args);
    const target = parts[0];
    if (!target) continue;
    const prefix = kwStr(args, m[2] === 'include_router' ? 'prefix' : 'url_prefix') || '';
    edges.push({ parent: m[1], child: /^\w+$/.test(target) ? target : `\0${target}`, path: prefix, line: lineOf(m.index), endLine: lineOf(end) });
  }
  const prefixesOf = prefixResolver(edges, externalRoots(ctx, null), own);
  for (const e of edges) {
    for (const p of prefixesOf(e.parent)) ctx.mountDecls.push({ method: 'PREFIX', path: joinRoute(p, e.path), framework: 'fastapi/flask', line: e.line, endLine: e.endLine });
  }
  for (const m of src.matchAll(/@(\w+)\s*\.\s*(get|post|put|patch|delete|options|head|route|api_route|websocket)\s*\(/g)) {
    const { args, end } = callArgs(src, m.index + m[0].length - 1);
    const first = splitArgs(args)[0];
    const sub = strVal(first);
    if (sub === null) continue;
    let method = m[2].toUpperCase();
    if (method === 'ROUTE' || method === 'API_ROUTE') {
      const ms = (args.match(/methods\s*=\s*[[(]([^\])]*)[\])]/) || [])[1];
      const list = ms ? [...ms.matchAll(/['"](\w+)['"]/g)].map((x) => x[1].toUpperCase()) : [];
      method = list.length === 1 ? list[0] : 'ANY';
    }
    if (method === 'WEBSOCKET') method = 'WS';
    for (const pre of prefixesOf(m[1])) ctx.routes.push({ method, path: joinRoute(pre, sub), framework: 'fastapi/flask', line: lineOf(m.index), endLine: lineOf(end) });
  }
}

/* ------------------------------------------------------ Spring / ASP.NET --- */

const CLASS_AFTER = /^\s*(?:(?:public|private|protected|internal|abstract|final|open|data|static|sealed|partial)\s+)*(?:class|interface|object|record)\b/;

/** True when the annotation/attribute ending at `end` decorates a class. */
function decoratesClass(src, end, kind) {
  let rest = src.slice(end + 1, end + 2000);
  const ann = kind === 'spring' ? /^\s*@[\w.]+(?:\s*\()?/ : /^\s*\[[^\]]*\]/;
  for (let i = 0; i < 20; i++) {
    const m = rest.match(ann);
    if (!m) break;
    if (kind === 'spring' && m[0].trimEnd().endsWith('(')) {
      const open = m[0].lastIndexOf('(');
      const { end: e } = callArgs(rest, open);
      rest = rest.slice(e + 1);
    } else rest = rest.slice(m[0].length);
  }
  return CLASS_AFTER.test(rest);
}

function springPaths(args) {
  if (args === null) return [''];
  const arr = args.match(/(?:^|[\s,(])(?:value|path)\s*=\s*[{[]([^}\]]*)[}\]]/) || args.match(/^\s*[{[]([^}\]]*)[}\]]/);
  if (arr) { const list = [...arr[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]); return list.length ? list : ['']; }
  const kw = kwStr(args, 'value|path');
  if (kw !== null) return [kw];
  const first = strVal(splitArgs(args)[0]);
  if (first !== null) return [first];
  if (/^\s*$/.test(args) || /^\s*(?:method|produces|consumes|params|headers|name)\s*=/.test(args)) return [''];
  return null; // computed (constant reference)
}

function classMappingRoutes(ctx, kind) {
  const { src, lineOf } = ctx;
  const re = kind === 'spring'
    ? /@(Get|Post|Put|Patch|Delete|Request)Mapping\b(\s*\()?/g
    : /\[\s*(Http(?:Get|Post|Put|Patch|Delete)|Route)\b(\s*\()?/g;
  const decls = [];
  for (const m of src.matchAll(re)) {
    let args = null; let end = m.index + m[0].length - 1;
    if (m[2]) { const r = callArgs(src, m.index + m[0].length - 1); args = r.args; end = r.end; }
    if (kind === 'aspnet') { const close = src.indexOf(']', end); if (close >= 0) end = close; }
    const paths = kind === 'spring' ? springPaths(args) : (args === null ? [''] : (strVal(splitArgs(args)[0]) !== null ? [strVal(splitArgs(args)[0])] : (kwStr(args, 'template') !== null ? [kwStr(args, 'template')] : null)));
    if (paths === null) continue;
    let method = m[1].toUpperCase();
    if (kind === 'spring') {
      if (method === 'REQUEST') { const rm = args && args.match(/method\s*=\s*[{[]?\s*(?:RequestMethod\.)?([A-Z]+)/); method = rm ? rm[1] : 'ANY'; }
    } else method = method === 'ROUTE' ? 'ANY' : method.replace(/^HTTP/, '');
    decls.push({ at: m.index, method, paths, line: lineOf(m.index), endLine: lineOf(end), isClass: decoratesClass(src, end, kind) });
  }
  const classes = decls.filter((d) => d.isClass);
  for (const d of decls) {
    if (d.isClass) continue;
    const cls = [...classes].reverse().find((c) => c.at < d.at);
    const prefixes = cls ? cls.paths : [''];
    for (const pre of prefixes) for (const p of d.paths) {
      ctx.routes.push({ method: d.method, path: joinRoute(pre, p), framework: kind, line: d.line, endLine: d.endLine });
    }
  }
}

/** ASP.NET minimal APIs with MapGroup prefixes. */
function minimalApiRoutes(ctx) {
  const { src, lineOf } = ctx;
  const edges = [];
  for (const m of src.matchAll(/\b(?:var|[\w<>]+)\s+(\w+)\s*=\s*(\w+)\s*\.\s*MapGroup\s*\(\s*"([^"]*)"/g)) edges.push({ parent: m[2], child: m[1], path: m[3] });
  const prefixesOf = prefixResolver(edges, () => ['']);
  for (const m of src.matchAll(/\b(\w+)\s*\.\s*Map(Get|Post|Put|Patch|Delete)\s*\(\s*"([^"]*)"/g)) {
    for (const pre of prefixesOf(m[1])) ctx.routes.push({ method: m[2].toUpperCase(), path: joinRoute(pre, m[3]), framework: 'aspnet', line: lineOf(m.index), endLine: lineOf(m.index + m[0].length) });
  }
}

/* ------------------------------------------------------------------ Go --- */

function goRoutes(ctx) {
  const { src, lineOf } = ctx;
  const edges = [];
  for (const m of src.matchAll(/\b(\w+)\s*:?=\s*(\w+)\s*\.\s*Group\s*\(\s*"([^"]*)"/g)) edges.push({ parent: m[2], child: m[1], path: m[3] });
  const prefixesOf = prefixResolver(edges, () => ['']);
  for (const m of src.matchAll(/\b(\w+)\s*\.\s*(HandleFunc|Handle|GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete)\s*\(\s*"([^"]*)"/g)) {
    let method = m[2].toUpperCase();
    let p = m[3];
    const pat = p.match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/.*)$/); // Go 1.22 "GET /x"
    if (pat && (method === 'HANDLEFUNC' || method === 'HANDLE')) { method = pat[1]; p = pat[2]; }
    if (!p.startsWith('/')) continue;
    if (method === 'HANDLEFUNC' || method === 'HANDLE') method = 'ANY';
    for (const pre of prefixesOf(m[1])) ctx.routes.push({ method, path: joinRoute(pre, p), framework: 'go', line: lineOf(m.index), endLine: lineOf(m.index + m[0].length) });
  }
}

/* ------------------------------------------------- cross-file mounts --- */

/**
 * Mounts that an importing file applies to routers it imports:
 * Express `app.use('/api', usersRouter)`, Fastify `register(routes, { prefix })`,
 * FastAPI `include_router(users.router, prefix='/users')`, Flask `register_blueprint`.
 * @param {string} path importer path
 * @param {string} text importer content
 * @param {(from: string, spec: string) => string|null} resolve module resolver
 * @returns {{ file: string, export: string, prefix: string }[]}
 */
export function mountsFromImporter(path, text, resolve) {
  if (!text) return [];
  const src = maskComments(text, path);
  const out = [];
  if (JS_RE.test(path)) {
    const bind = new Map(); // local -> { spec, export }  (export '*' = namespace)
    for (const m of src.matchAll(/\bimport\s+([\w$]+)\s*(?:,\s*\{[^}]*\}\s*)?from\s*['"]([^'"]+)['"]/g)) bind.set(m[1], { spec: m[2], export: 'default' });
    for (const m of src.matchAll(/\bimport\s*(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
      for (const part of m[1].split(',')) { const [a, b] = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/); if (a) bind.set((b || a).trim(), { spec: m[2], export: a.trim() }); }
    }
    for (const m of src.matchAll(/\bimport\s*\*\s*as\s+([\w$]+)\s+from\s*['"]([^'"]+)['"]/g)) bind.set(m[1], { spec: m[2], export: '*' });
    for (const m of src.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)(?:\.([\w$]+))?/g)) bind.set(m[1], { spec: m[2], export: m[3] || 'default' });
    for (const m of src.matchAll(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      for (const part of m[1].split(',')) { const [a, b] = part.trim().split(/\s*:\s*/); if (a) bind.set((b || a).trim(), { spec: m[2], export: a.trim() }); }
    }
    // in-file prefix of the parent (e.g. api = Router(); app.use('/api', api); api.use('/users', users))
    const edges = [];
    for (const m of src.matchAll(/\b([\w$]+)\s*\.\s*(use|register)\s*\(/g)) {
      const { args } = callArgs(src, m.index + m[0].length - 1);
      const parts = splitArgs(args);
      let prefix = null; let target = null;
      if (m[2] === 'use' && parts.length >= 2 && strVal(parts[0]) !== null) { prefix = strVal(parts[0]); target = parts[parts.length - 1]; }
      else if (m[2] === 'use' && parts.length === 1) { prefix = ''; target = parts[0]; }
      else if (m[2] === 'register' && parts.length >= 1) { prefix = (parts[1] && kwStr(parts[1], 'prefix')) || ''; target = parts[0]; }
      if (prefix === null || !target) continue;
      edges.push({ parent: m[1], child: (target.match(/^([\w$]+)(?:\.routes\(\))?$/) || [])[1] || null, path: prefix, target });
    }
    const prefixesOf = prefixResolver(edges.filter((e) => e.child).map((e) => ({ parent: e.parent, child: e.child, path: e.path })), () => ['']);
    for (const e of edges) {
      let spec = null; let exp = null;
      const req = e.target.match(/^(?:require|import)\(\s*['"]([^'"]+)['"]\s*\)(?:\.([\w$]+))?$/);
      const ns = e.target.match(/^([\w$]+)\.([\w$]+)$/);
      if (req) { spec = req[1]; exp = req[2] || 'default'; }
      else if (e.child && bind.has(e.child)) { const b = bind.get(e.child); spec = b.spec; exp = b.export === '*' ? '*' : b.export; }
      else if (ns && bind.has(ns[1]) && bind.get(ns[1]).export === '*') { spec = bind.get(ns[1]).spec; exp = ns[2]; }
      if (!spec) continue;
      const file = resolve(path, spec);
      if (!file) continue;
      for (const p of prefixesOf(e.parent)) out.push({ file, export: exp, prefix: joinRoute(p, e.path) });
    }
  } else if (PY_RE.test(path)) {
    const bind = new Map(); // alias -> { spec, name } (from spec import name) | { module }
    for (const m of src.matchAll(/^\s*from\s+(\.*[\w.]*)\s+import\s+\(?([\w\s,]+?)\)?\s*$/gm)) {
      for (const part of m[2].split(',')) {
        const [name, alias] = part.trim().split(/\s+as\s+/);
        if (!name) continue;
        bind.set((alias || name).trim(), { spec: m[1], name: name.trim() });
      }
    }
    for (const m of src.matchAll(/^\s*import\s+([\w.]+)(?:\s+as\s+(\w+))?\s*$/gm)) bind.set(m[2] || m[1], { module: m[1] });
    const modSpec = (spec, name) => (spec.endsWith('.') ? spec + name : `${spec}.${name}`);
    const edges = [];
    for (const m of src.matchAll(/\b(\w+)\s*\.\s*(include_router|register_blueprint)\s*\(/g)) {
      const { args } = callArgs(src, m.index + m[0].length - 1);
      const target = splitArgs(args)[0];
      if (!target) continue;
      edges.push({ parent: m[1], target, path: kwStr(args, m[2] === 'include_router' ? 'prefix' : 'url_prefix') || '' });
    }
    const own = new Map();
    for (const m of src.matchAll(/^\s*(\w+)\s*(?::\s*[\w.]+\s*)?=\s*(?:[\w.]+\.)?(APIRouter|Blueprint)\s*\(/gm)) {
      const { args } = callArgs(src, m.index + m[0].length - 1);
      const pre = kwStr(args, m[2] === 'Blueprint' ? 'url_prefix' : 'prefix');
      if (pre) own.set(m[1], pre);
    }
    const prefixesOf = prefixResolver(edges.filter((e) => /^\w+$/.test(e.target)).map((e) => ({ parent: e.parent, child: e.target, path: e.path })), () => [''], own);
    for (const e of edges) {
      const [head, member] = e.target.split('.');
      const b = bind.get(head);
      if (!b) continue;
      let file = null; let exp = null;
      if (b.module && member) { file = resolve(path, b.module); exp = member; }
      else if (b.spec !== undefined && member) { file = resolve(path, modSpec(b.spec, b.name)); exp = member; }
      else if (b.spec !== undefined && !member) { file = resolve(path, b.spec); exp = b.name; }
      if (!file || file === path) continue;
      for (const p of prefixesOf(e.parent)) out.push({ file, export: exp, prefix: joinRoute(p, e.path) });
    }
  }
  return out;
}
