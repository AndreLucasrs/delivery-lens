// Detection of touched "systems": API routes, database, infra, CI and config.
// Every detector is a pure function over (path, before, after, diff lines) so it
// can be tested without git.

import { routesInFile, supportsFileRoutes } from './routes.js';

const base = (p) => p.split('/').pop();
const METHODS = 'get|post|put|patch|delete|options|head|all';

/* ------------------------------------------------------------------ API --- */

/** Regex route patterns applied line by line to added/removed lines. */
const ROUTE_PATTERNS = [
  // FastAPI / Flask / APIRouter: @app.get("/x") @router.post("/x") @bp.route("/x")
  { framework: 'fastapi/flask', re: /^\s*@\w+\.(get|post|put|patch|delete|route|api_route|websocket)\(\s*[rf]?['"]([^'"]*)['"]/ },
  // Express / Fastify / Koa-router / Hono / Elysia: app.get('/x', ...)
  { framework: 'express/fastify', re: new RegExp(`\\b(?:app|router|server|fastify|api|route|r|instance|routes)\\.(${METHODS})\\s*(?:<[^>]*>)?\\(\\s*['"\`]([^'"\`]+)['"\`]`) },
  // Fastify route({ method: 'GET', url: '/x' }) on one line
  { framework: 'fastify', re: /method\s*:\s*\[?\s*['"]([A-Z]+)['"][^)]*?url\s*:\s*['"]([^'"]+)['"]/ },
  // Spring: @GetMapping("/x") @RequestMapping(value = "/x")
  { framework: 'spring', re: /@(Get|Post|Put|Patch|Delete|Request)Mapping\s*(?:\(\s*(?:(?:value|path)\s*=\s*)?\{?\s*"([^"]*)")?/ },
  // ASP.NET: [HttpGet("x")] [Route("api/x")]
  { framework: 'aspnet', re: /\[(Http(?:Get|Post|Put|Patch|Delete)|Route)(?:\(\s*"([^"]*)"[^)]*\))?\]/ },
  // ASP.NET minimal APIs: app.MapGet("/x", ...)
  { framework: 'aspnet', re: /\.Map(Get|Post|Put|Patch|Delete)\(\s*"([^"]+)"/ },
  // Go net/http, gin, echo, chi, fiber: r.GET("/x", ...) mux.HandleFunc("/x", ...)
  { framework: 'go', re: /\.(HandleFunc|Handle|GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete)\(\s*"(\/[^"]*)"/ },
  // NestJS: @Get('x') @Controller('x')
  { framework: 'nestjs', re: /@(Get|Post|Put|Patch|Delete|Controller)\(\s*['"]([^'"]*)['"]\s*\)/ },
];

const ROUTE_FILE_EXT = /\.(m?[jt]sx?|cjs|py|java|kt|cs|go|rb|php)$/;

/** @returns {{method:string, path:string, framework:string}|null} */
export function matchRoute(line) {
  for (const { framework, re } of ROUTE_PATTERNS) {
    const m = line.match(re);
    if (!m) continue;
    let method = (m[1] || '').toUpperCase();
    let path = m[2] ?? '';
    if (framework === 'express/fastify' || framework === 'go') {
      if (!path.startsWith('/') && path !== '*') continue; // avoid map.get('key') / http.Get(url)
    }
    if (framework === 'spring') method = method === 'REQUEST' ? 'ANY' : method;
    if (framework === 'aspnet') method = method.replace(/^HTTP/, '') || 'ANY';
    if (method === 'ROUTE' || method === 'HANDLEFUNC' || method === 'HANDLE' || method === 'API_ROUTE') method = 'ANY';
    if (method === 'CONTROLLER') method = 'PREFIX';
    if (method === 'WEBSOCKET') method = 'WS';
    return { method, path: path || '/', framework };
  }
  return null;
}

/** File-system routes (Next.js app/pages router, SvelteKit, Remix-ish). */
export function fileRoute(path) {
  let m = path.match(/(?:^|\/)app\/(.*?)\/?route\.(?:m?[jt]sx?)$/);
  if (m) return { method: 'ANY', path: '/' + m[1].replace(/\([^)]*\)\/?/g, ''), framework: 'next-app-router' };
  m = path.match(/(?:^|\/)pages\/(api\/.*?)(?:\/index)?\.(?:m?[jt]sx?)$/);
  if (m) return { method: 'ANY', path: '/' + m[1], framework: 'next-pages-api' };
  m = path.match(/(?:^|\/)src\/routes\/(.*?)\/?\+server\.(?:[jt]s)$/);
  if (m) return { method: 'ANY', path: '/' + m[1], framework: 'sveltekit' };
  return null;
}

/**
 * Routes touched by a file change.
 * With file contents (`before`/`after`), routes are parsed per file (multi-line
 * declarations, in-file and imported prefixes) and compared: present only at
 * head = added, only at base = removed, in both with the declaration on a
 * changed line = modified. Without contents, falls back to single-line regexes
 * on the changed lines.
 * @param {{ before?: string|null, after?: string|null, oldPath?: string, mountsBefore?: any[], mountsAfter?: any[] }} [opts]
 */
export function detectRoutes(path, status, added, removed, opts = {}) {
  const out = [];
  const fr = fileRoute(path);
  if (fr) out.push({ ...fr, change: status === 'deleted' ? 'removed' : status === 'added' ? 'added' : 'modified', file: path, line: null });
  if (!ROUTE_FILE_EXT.test(path)) return out;
  const { before = null, after = null, oldPath = path, mountsBefore = [], mountsAfter = [] } = opts;
  if ((before !== null || after !== null) && supportsFileRoutes(path)) {
    const a = routesInFile(path, after, { mounts: mountsAfter });
    const b = routesInFile(oldPath, before, { mounts: mountsBefore });
    const addedLines = new Set(added.map((l) => l.line));
    const removedLines = new Set(removed.map((l) => l.line));
    const touches = (r, set) => { for (let i = r.line; i <= r.endLine; i++) if (set.has(i)) return true; return false; };
    const key = (r) => `${r.method} ${r.path}`;
    const pick = (list, set) => {
      const m = new Map();
      for (const r of list) { const k = key(r); const prev = m.get(k); if (!prev || (!touches(prev, set) && touches(r, set))) m.set(k, r); }
      return m;
    };
    const plus = pick([...a.routes, ...a.mounts], addedLines);
    const minus = pick([...b.routes, ...b.mounts], removedLines);
    for (const [k, r] of plus) {
      const old = minus.get(k);
      const change = !old ? 'added' : (touches(r, addedLines) || touches(old, removedLines)) ? 'modified' : null;
      if (!change || (r.method === 'PREFIX' && change === 'modified' && !touches(r, addedLines))) continue;
      out.push({ method: r.method, path: r.path, framework: r.framework, line: r.line, change, file: path });
    }
    for (const [k, r] of minus) if (!plus.has(k)) out.push({ method: r.method, path: r.path, framework: r.framework, line: r.line, change: 'removed', file: path });
    return out;
  }
  const plus = new Map();
  const minus = new Map();
  for (const l of added) { const r = matchRoute(l.text); if (r) plus.set(`${r.method} ${r.path}`, { ...r, line: l.line }); }
  for (const l of removed) { const r = matchRoute(l.text); if (r) minus.set(`${r.method} ${r.path}`, { ...r, line: l.line }); }
  for (const [k, r] of plus) out.push({ ...r, change: minus.has(k) ? 'modified' : 'added', file: path });
  for (const [k, r] of minus) if (!plus.has(k)) out.push({ ...r, change: 'removed', file: path });
  return out;
}

/* ------------------------------------------------------------------- DB --- */

export function isMigrationPath(p) {
  return /(^|\/)(migrations?|migrate|db\/migrate|alembic\/versions|flyway|liquibase|changelog)\//i.test(p)
    || /(^|\/)V\d+(_\d+)*__[^/]+\.sql$/.test(p);
}

const SQL_OPS = [
  [/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"[]?([\w.]+)/gi, 'create table'],
  [/\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?[`"[]?([\w.]+)/gi, 'drop table'],
  [/\bALTER\s+TABLE\s+(?:ONLY\s+)?[`"[]?([\w.]+)[`"\]]?\s+(ADD|DROP|ALTER|RENAME)\s+(?:COLUMN\s+)?(?:CONSTRAINT\s+)?(?:IF\s+(?:NOT\s+)?EXISTS\s+)?[`"[]?(\w+)?/gi, 'alter table'],
  [/\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?[`"]?(\w+)[`"]?\s+ON\s+[`"]?([\w.]+)/gi, 'create index'],
  [/\bDROP\s+INDEX\s+(?:IF\s+EXISTS\s+)?[`"]?([\w.]+)/gi, 'drop index'],
  [/\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW\s+[`"]?([\w.]+)/gi, 'create view'],
  [/\bCREATE\s+TYPE\s+[`"]?([\w.]+)/gi, 'create type'],
  [/\bCREATE\s+EXTENSION\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"]?([\w-]+)/gi, 'create extension'],
];

/** Parse SQL text into a list of schema operations. */
export function sqlOperations(sql) {
  const ops = [];
  for (const [re, op] of SQL_OPS) {
    for (const m of sql.matchAll(re)) {
      if (op === 'alter table') ops.push({ op: `${m[2].toLowerCase()} ${m[3] ? 'column' : ''}`.trim(), target: m[1], detail: m[3] || null });
      else if (op === 'create index') ops.push({ op, target: m[2], detail: m[1] });
      else ops.push({ op, target: m[1], detail: null });
    }
  }
  return ops;
}

/** Framework migrations written in code (Alembic, Django, Rails, Knex, TypeORM, Sequelize, EF). */
export function codeMigrationOperations(text) {
  const ops = [];
  const pats = [
    [/op\.create_table\(\s*['"](\w+)/g, 'create table'],
    [/op\.drop_table\(\s*['"](\w+)/g, 'drop table'],
    [/op\.add_column\(\s*['"](\w+)['"]\s*,\s*sa\.Column\(\s*['"](\w+)/g, 'add column'],
    [/op\.drop_column\(\s*['"](\w+)['"]\s*,\s*['"](\w+)/g, 'drop column'],
    [/op\.create_index\(\s*[^,]+,\s*['"](\w+)/g, 'create index'],
    [/migrations\.CreateModel\(\s*name\s*=\s*['"](\w+)/g, 'create model'],
    [/migrations\.DeleteModel\(\s*name\s*=\s*['"](\w+)/g, 'delete model'],
    [/migrations\.AddField\(\s*model_name\s*=\s*['"](\w+)['"]\s*,\s*name\s*=\s*['"](\w+)/g, 'add field'],
    [/migrations\.RemoveField\(\s*model_name\s*=\s*['"](\w+)['"]\s*,\s*name\s*=\s*['"](\w+)/g, 'remove field'],
    [/\bcreate_table\s+:(\w+)/g, 'create table'],
    [/\bdrop_table\s+:(\w+)/g, 'drop table'],
    [/\badd_column\s+:(\w+)\s*,\s*:(\w+)/g, 'add column'],
    [/\bremove_column\s+:(\w+)\s*,\s*:(\w+)/g, 'drop column'],
    [/\.createTable\(\s*['"](\w+)/g, 'create table'],
    [/\.dropTable(?:IfExists)?\(\s*['"](\w+)/g, 'drop table'],
    [/\.addColumn\(\s*['"](\w+)['"]\s*,\s*(?:new\s+TableColumn\(\s*\{\s*name\s*:\s*)?['"](\w+)/g, 'add column'],
    [/\.removeColumn\(\s*['"](\w+)['"]\s*,\s*['"](\w+)/g, 'drop column'],
    [/migrationBuilder\.CreateTable\(\s*name:\s*"(\w+)"/g, 'create table'],
    [/migrationBuilder\.DropTable\(\s*name:\s*"(\w+)"/g, 'drop table'],
    [/migrationBuilder\.AddColumn<[^>]+>\(\s*name:\s*"(\w+)"[\s\S]{0,200}?table:\s*"(\w+)"/g, 'add column*'],
    [/migrationBuilder\.DropColumn\(\s*name:\s*"(\w+)"[\s\S]{0,200}?table:\s*"(\w+)"/g, 'drop column*'],
    // Liquibase XML and YAML changelogs
    [/<createTable\b[^>]*?\btableName="([\w.]+)"/g, 'create table'],
    [/<dropTable\b[^>]*?\btableName="([\w.]+)"/g, 'drop table'],
    [/<addColumn\b[^>]*?\btableName="([\w.]+)"[^>]*>\s*<column\b[^>]*?\bname="(\w+)"/g, 'add column'],
    [/<dropColumn\b[^>]*?\btableName="([\w.]+)"[^>]*?\bcolumnName="(\w+)"/g, 'drop column'],
    [/-\s*createTable:\s*\n(?:\s+[\w]+:.*\n)*?\s+tableName:\s*['"]?([\w.]+)/g, 'create table'],
    [/-\s*dropTable:\s*\n(?:\s+[\w]+:.*\n)*?\s+tableName:\s*['"]?([\w.]+)/g, 'drop table'],
  ];
  for (const [re, op] of pats) {
    for (const m of text.matchAll(re)) {
      if (op === 'add column*' || op === 'drop column*') ops.push({ op: op.slice(0, -1), target: m[2], detail: m[1] });
      else ops.push({ op, target: m[1], detail: m[2] || null });
    }
  }
  // Raw SQL embedded in code migrations (queryRunner.query("CREATE TABLE ..."), op.execute)
  return ops.concat(sqlOperations(text));
}

/** Operations present at head and not at base (multiset difference, head order). */
export function opsDiff(beforeOps, afterOps) {
  const left = new Map();
  const key = (o) => `${o.op}\0${o.target}\0${o.detail ?? ''}`;
  for (const o of beforeOps) left.set(key(o), (left.get(key(o)) || 0) + 1);
  return afterOps.filter((o) => { const n = left.get(key(o)) || 0; if (n) { left.set(key(o), n - 1); return false; } return true; });
}

/** Prisma schema: models/enums and their fields. */
export function parsePrisma(text) {
  const blocks = new Map();
  if (!text) return blocks;
  for (const m of text.matchAll(/^(model|enum|view|type)\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    const fields = new Map();
    for (const line of m[3].split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('//') || t.startsWith('@@')) continue;
      const [name, ...rest] = t.split(/\s+/);
      fields.set(name, rest.join(' '));
    }
    blocks.set(`${m[1]} ${m[2]}`, fields);
  }
  return blocks;
}

export function diffPrisma(before, after) {
  const a = parsePrisma(before);
  const b = parsePrisma(after);
  const changes = [];
  for (const [k, fields] of b) {
    if (!a.has(k)) { changes.push({ op: `add ${k.split(' ')[0]}`, target: k.split(' ')[1], detail: [...fields.keys()].join(', ') }); continue; }
    const old = a.get(k);
    const addedF = [...fields.keys()].filter((f) => !old.has(f));
    const removedF = [...old.keys()].filter((f) => !fields.has(f));
    const changedF = [...fields.keys()].filter((f) => old.has(f) && old.get(f) !== fields.get(f));
    if (addedF.length) changes.push({ op: 'add field', target: k.split(' ')[1], detail: addedF.join(', ') });
    if (removedF.length) changes.push({ op: 'remove field', target: k.split(' ')[1], detail: removedF.join(', ') });
    if (changedF.length) changes.push({ op: 'change field', target: k.split(' ')[1], detail: changedF.join(', ') });
  }
  for (const k of a.keys()) if (!b.has(k)) changes.push({ op: `remove ${k.split(' ')[0]}`, target: k.split(' ')[1], detail: null });
  return changes;
}

const ORM_PATTERNS = [
  [/@Entity\b/, 'jpa/typeorm'],
  [/^\s*class\s+(\w+)\s*\([^)]*\b(?:models\.Model|Base|DeclarativeBase|SQLModel|db\.Model)\b/m, 'django/sqlalchemy'],
  [/__tablename__\s*=/, 'sqlalchemy'],
  [/\bsequelize\.define\(|extends\s+Model\b.*\binit\(/, 'sequelize'],
  [/new\s+(?:mongoose\.)?Schema\(/, 'mongoose'],
  [/\bgorm\.Model\b/, 'gorm'],
  [/\bpgTable\(|\bmysqlTable\(|\bsqliteTable\(/, 'drizzle'],
  [/\bDbSet<\w+>/, 'ef-core'],
];

export function ormKind(text) {
  if (!text) return null;
  for (const [re, kind] of ORM_PATTERNS) if (re.test(text)) return kind;
  return null;
}

/** Classify a file as a DB artifact and describe its schema change. */
export function detectDb(path, status, before, after, added, removed) {
  const b = base(path);
  if (b.endsWith('.prisma')) {
    return { kind: 'prisma-schema', file: path, change: status, operations: diffPrisma(before || '', after || '') };
  }
  if (isMigrationPath(path) || (b.endsWith('.sql') && /(schema|migration|ddl)/i.test(path))) {
    const parse = path.endsWith('.sql') ? sqlOperations : codeMigrationOperations;
    // Whole statements: with both revisions, diff the parsed operations so a
    // statement spread over several lines counts even when one line changed.
    const ops = status === 'added' ? parse(after || '')
      : (before !== null && after !== null) ? opsDiff(parse(before), parse(after))
        : parse(added.map((l) => l.text).join('\n'));
    if (status === 'deleted') return { kind: 'migration', file: path, change: status, operations: [] };
    if (ops.length || /\.(sql|py|rb|[jt]s|cs|xml|ya?ml)$/.test(path)) return { kind: 'migration', file: path, change: status, operations: ops };
  }
  if (b.endsWith('.sql')) return { kind: 'sql', file: path, change: status, operations: status === 'added' ? sqlOperations(after || '') : (before !== null && after !== null) ? opsDiff(sqlOperations(before), sqlOperations(after)) : sqlOperations(added.map((l) => l.text).join('\n')) };
  const orm = ormKind(after) || ormKind(before);
  if (orm && /\.(py|java|kt|[jt]s|go|cs|rb)$/.test(path) && !/(^|\/)(test|tests|__tests__)\//.test(path)) {
    const names = new Set();
    for (const l of [...added, ...removed]) {
      const m = l.text.match(/\bclass\s+(\w+)/) || l.text.match(/\btype\s+(\w+)\s+struct/) || l.text.match(/(?:pgTable|define|model)\(\s*['"](\w+)/);
      if (m) names.add(m[1]);
    }
    return { kind: 'orm-model', orm, file: path, change: status, operations: [...names].sort().map((n) => ({ op: 'model touched', target: n, detail: null })) };
  }
  return null;
}

/* ---------------------------------------------------------------- INFRA --- */

export const CI_PROVIDERS = [
  { provider: 'github-actions', match: (p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p) },
  { provider: 'gitea-actions', match: (p) => /^\.gitea\/workflows\/[^/]+\.ya?ml$/.test(p) },
  { provider: 'forgejo-actions', match: (p) => /^\.forgejo\/workflows\/[^/]+\.ya?ml$/.test(p) },
  { provider: 'gitlab-ci', match: (p) => /(^|\/)\.gitlab-ci\.ya?ml$/.test(p) || /^\.gitlab\/ci\/.*\.ya?ml$/.test(p) },
  { provider: 'azure-pipelines', match: (p) => /(^|\/)azure-pipelines[^/]*\.ya?ml$/.test(p) || /^\.azure-pipelines\/.*\.ya?ml$/.test(p) || /^\.azuredevops\/.*\.ya?ml$/.test(p) },
  { provider: 'bitbucket-pipelines', match: (p) => /(^|\/)bitbucket-pipelines\.ya?ml$/.test(p) },
  { provider: 'jenkins', match: (p) => /(^|\/)Jenkinsfile[^/]*$/.test(p) },
  { provider: 'circleci', match: (p) => /^\.circleci\/config\.ya?ml$/.test(p) },
  { provider: 'woodpecker', match: (p) => /^\.woodpecker(\.ya?ml|\/.*\.ya?ml)$/.test(p) },
];

/** Best-effort job/stage names for a CI file. */
export function ciJobs(provider, text) {
  if (!text) return [];
  const names = new Set();
  const lines = text.split('\n');
  if (/actions$/.test(provider)) {
    let inJobs = false;
    for (const l of lines) {
      if (/^jobs:\s*$/.test(l)) { inJobs = true; continue; }
      if (inJobs && /^\S/.test(l)) inJobs = false;
      const m = inJobs && l.match(/^ {2}([\w-]+):\s*$/);
      if (m) names.add(m[1]);
    }
  } else if (provider === 'gitlab-ci') {
    const reserved = new Set(['stages', 'variables', 'default', 'include', 'workflow', 'image', 'services', 'before_script', 'after_script', 'cache', 'pages']);
    for (const l of lines) { const m = l.match(/^([.\w][\w .:/-]*):\s*$/); if (m && !reserved.has(m[1]) && !m[1].startsWith('.')) names.add(m[1]); }
  } else if (provider === 'azure-pipelines') {
    for (const l of lines) { const m = l.match(/^\s*-\s*(stage|job|deployment|template):\s*['"]?([^'"\s#]+)/); if (m) names.add(`${m[1]}:${m[2]}`); }
  } else if (provider === 'bitbucket-pipelines') {
    for (const l of lines) { const m = l.match(/^\s*name:\s*['"]?([^'"#\n]+?)['"]?\s*$/); if (m) names.add(m[1]); }
  } else if (provider === 'jenkins') {
    for (const m of text.matchAll(/stage\s*\(\s*['"]([^'"]+)['"]/g)) names.add(m[1]);
  } else if (provider === 'circleci') {
    let inJobs = false;
    for (const l of lines) {
      if (/^jobs:\s*$/.test(l)) { inJobs = true; continue; }
      if (inJobs && /^\S/.test(l)) inJobs = false;
      const m = inJobs && l.match(/^ {2}([\w-]+):\s*$/);
      if (m) names.add(m[1]);
    }
  }
  return [...names].sort();
}

function listDiff(before, after) {
  const a = new Set(before);
  const b = new Set(after);
  return { added: [...b].filter((x) => !a.has(x)).sort(), removed: [...a].filter((x) => !b.has(x)).sort() };
}

function composeServices(text) {
  if (!text) return [];
  const out = [];
  let inServices = false;
  let indent = null;
  for (const l of text.split('\n')) {
    if (/^services:\s*$/.test(l)) { inServices = true; continue; }
    if (inServices && /^\S/.test(l)) inServices = false;
    if (!inServices) continue;
    const m = l.match(/^(\s+)([\w.-]+):\s*$/);
    if (m) { if (indent === null) indent = m[1].length; if (m[1].length === indent) out.push(m[2]); }
  }
  return out;
}

function terraformResources(text) {
  if (!text) return [];
  return [...text.matchAll(/^\s*(resource|data|module|variable|output)\s+"([^"]+)"(?:\s+"([^"]+)")?/gm)].map((m) => [m[1], m[2], m[3]].filter(Boolean).join('.'));
}

function k8sObjects(text) {
  if (!text) return [];
  const out = [];
  for (const doc of text.split(/^---\s*$/m)) {
    const kind = doc.match(/^kind:\s*(\S+)/m)?.[1];
    if (!kind || !/^apiVersion:/m.test(doc)) continue;
    const name = doc.match(/^metadata:\s*\n(?:\s+.*\n)*?\s+name:\s*['"]?([^'"\s]+)/m)?.[1] || '?';
    out.push(`${kind}/${name}`);
  }
  return out;
}

function dockerInfo(text) {
  if (!text) return [];
  const out = [];
  for (const m of text.matchAll(/^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)/gim)) out.push(`FROM ${m[1]}`);
  for (const m of text.matchAll(/^\s*EXPOSE\s+(.+)$/gim)) out.push(`EXPOSE ${m[1].trim()}`);
  return out;
}

export function detectInfra(path, status, before, after) {
  const b = base(path);
  for (const ci of CI_PROVIDERS) {
    if (ci.match(path)) {
      const d = listDiff(ciJobs(ci.provider, before), ciJobs(ci.provider, after));
      return { kind: 'ci', provider: ci.provider, file: path, change: status, items: ciJobs(ci.provider, after || before), added: d.added, removed: d.removed };
    }
  }
  if (/^(Dockerfile|Containerfile)([.-].*)?$/.test(b) || b.endsWith('.Dockerfile') || b === '.dockerignore') {
    const d = listDiff(dockerInfo(before), dockerInfo(after));
    return { kind: 'docker', file: path, change: status, items: dockerInfo(after || before), ...d };
  }
  if (/^(docker-)?compose([.-][\w.-]+)?\.ya?ml$/.test(b)) {
    const d = listDiff(composeServices(before), composeServices(after));
    return { kind: 'compose', file: path, change: status, items: composeServices(after || before), ...d };
  }
  if (/\.(tf|tfvars|hcl)$/.test(b)) {
    const d = listDiff(terraformResources(before), terraformResources(after));
    return { kind: 'terraform', file: path, change: status, items: terraformResources(after || before), ...d };
  }
  if (b === 'Chart.yaml' || /(^|\/)(charts?|helm)\//.test(path) && /\.(ya?ml|tpl)$/.test(b)) {
    return { kind: 'helm', file: path, change: status, items: k8sObjects(after || before), ...listDiff(k8sObjects(before), k8sObjects(after)) };
  }
  if (/\.ya?ml$/.test(b) && (/(^|\/)(k8s|kubernetes|manifests|deploy|kustomize|overlays|base)\//.test(path) || b === 'kustomization.yaml' || /^apiVersion:/m.test(after || before || '') && /^kind:/m.test(after || before || ''))) {
    const objs = k8sObjects(after || before);
    if (objs.length || b === 'kustomization.yaml') return { kind: 'kubernetes', file: path, change: status, items: objs, ...listDiff(k8sObjects(before), k8sObjects(after)) };
  }
  if (/^(fly\.toml|vercel\.json|netlify\.toml|render\.yaml|app\.yaml|serverless\.ya?ml|Procfile|railway\.json|wrangler\.toml|template\.ya?ml|samconfig\.toml|cdk\.json|Pulumi\.ya?ml)$/.test(b)) {
    return { kind: 'platform', file: path, change: status, items: [], added: [], removed: [] };
  }
  return null;
}

/* --------------------------------------------------------------- CONFIG --- */

const CONFIG_RE = [
  /(^|\/)\.env(\.[\w-]+)?$/, /\.config\.(m?[jt]s|cjs|json)$/, /(^|\/)tsconfig[^/]*\.json$/, /(^|\/)\.eslintrc/, /(^|\/)eslint\.config\./,
  /(^|\/)\.prettierrc/, /(^|\/)application[^/]*\.(ya?ml|properties)$/, /(^|\/)appsettings[^/]*\.json$/, /(^|\/)settings\.py$/,
  /(^|\/)config\/[^/]+\.(json|ya?ml|toml|ini|[jt]s)$/, /(^|\/)\.(nvmrc|node-version|python-version|tool-versions|editorconfig|npmrc|gitattributes|gitignore)$/,
  /(^|\/)(turbo|nx|lerna|renovate|biome)\.json$/, /(^|\/)\.github\/dependabot\.ya?ml$/, /(^|\/)(setup\.cfg|tox\.ini|pytest\.ini|ruff\.toml|\.ruff\.toml|mypy\.ini)$/,
  /(^|\/)Makefile$/, /(^|\/)\.pre-commit-config\.yaml$/, /(^|\/)CODEOWNERS$/,
];

export function isConfigPath(p) {
  return CONFIG_RE.some((re) => re.test(p));
}

/** Env var NAMES only (values are never read into the extraction). */
function envKeys(text) {
  if (!text) return [];
  return [...text.matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)].map((m) => m[1]);
}

function jsonTopKeys(text) {
  try { const j = JSON.parse(text); return j && typeof j === 'object' && !Array.isArray(j) ? Object.keys(j) : []; } catch { return []; }
}

function yamlTopKeys(text) {
  if (!text) return [];
  return [...text.matchAll(/^([A-Za-z_][\w.-]*):/gm)].map((m) => m[1]);
}

export function detectConfig(path, status, before, after) {
  if (!isConfigPath(path)) return null;
  const b = base(path);
  let keys = null;
  if (/^\.env/.test(b)) keys = 'env';
  else if (b.endsWith('.json')) keys = 'json';
  else if (/\.ya?ml$/.test(b)) keys = 'yaml';
  const fn = keys === 'env' ? envKeys : keys === 'json' ? jsonTopKeys : keys === 'yaml' ? yamlTopKeys : null;
  const d = fn ? listDiff(fn(before), fn(after)) : { added: [], removed: [] };
  return { kind: keys === 'env' ? 'env' : 'config', file: path, change: status, keysAdded: d.added, keysRemoved: d.removed };
}

/** Files whose inline diff must never be embedded in the report. */
export function isSensitivePath(p) {
  const b = base(p);
  if (/^\.env(\.(?!example$|sample$|template$|dist$)[\w-]+)?$/.test(b)) return true;
  return /\.(pem|key|p12|pfx|keystore|jks|kdbx)$/.test(b) || /^(id_rsa|id_ed25519|id_ecdsa)(\.pub)?$/.test(b)
    || /(^|[._-])(secrets?|credentials?)([._-]|$)/i.test(b);
}
