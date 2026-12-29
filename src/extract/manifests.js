// Dependency manifest parsers. Each parser returns Map<"scope:name", version>.
// They are deliberately forgiving: a parse failure yields an empty map.

const base = (p) => p.split('/').pop();

export const LOCKFILES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'bun.lock',
  'poetry.lock', 'Pipfile.lock', 'uv.lock', 'go.sum', 'Cargo.lock', 'Gemfile.lock', 'composer.lock',
  'packages.lock.json', 'gradle.lockfile',
]);

export function manifestFor(path) {
  return MANIFESTS.find((m) => m.match(path)) || null;
}

export function isLockfile(path) {
  return LOCKFILES.has(base(path));
}

function safe(fn) {
  return (s) => { try { return s == null ? new Map() : fn(s); } catch { return new Map(); } };
}

function parsePackageJsonRaw(s) {
  const j = JSON.parse(s);
  const out = new Map();
  for (const scope of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const [k, v] of Object.entries(j[scope] || {})) out.set(`${scope}:${k}`, String(v));
  }
  return out;
}
export const parsePackageJson = safe(parsePackageJsonRaw);

export const parseComposer = safe((s) => {
  const j = JSON.parse(s);
  const out = new Map();
  for (const scope of ['require', 'require-dev']) for (const [k, v] of Object.entries(j[scope] || {})) out.set(`${scope}:${k}`, String(v));
  return out;
});

/** Split a PEP 508 requirement into [name, spec]. */
function pep508(req) {
  const r = req.split(';')[0].trim();
  const m = r.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*(.*)$/);
  if (!m) return null;
  return [m[1].toLowerCase().replace(/_/g, '-'), m[3].trim() || '*'];
}

/** Minimal TOML section walker: returns [{ section, body }] */
function tomlSections(s) {
  const out = [];
  let section = '';
  let body = [];
  for (const line of s.split('\n')) {
    const m = line.match(/^\s*\[\[?([^\]]+)\]\]?\s*(#.*)?$/);
    if (m) { out.push({ section, body: body.join('\n') }); section = m[1].trim(); body = []; }
    else body.push(line);
  }
  out.push({ section, body: body.join('\n') });
  return out;
}

function tomlArray(body, key) {
  const re = new RegExp(`^\\s*${key.replace(/[-]/g, '\\-')}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'm');
  const m = body.match(re);
  if (!m) return [];
  return [...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]);
}

function tomlKeyValues(body) {
  const out = [];
  for (const line of body.split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9_.-]+|"[^"]+")\s*=\s*(.+?)\s*(#.*)?$/);
    if (!m) continue;
    const key = m[1].replace(/"/g, '');
    let v = m[2];
    const str = v.match(/^["']([^"']*)["']/);
    if (str) v = str[1];
    else {
      const ver = v.match(/version\s*=\s*["']([^"']+)["']/);
      v = ver ? ver[1] : (v.match(/(git|path)\s*=\s*["']([^"']+)["']/)?.[0] || v);
    }
    out.push([key, v]);
  }
  return out;
}

export const parsePyproject = safe((s) => {
  const out = new Map();
  for (const { section, body } of tomlSections(s)) {
    if (section === 'project') {
      for (const req of tomlArray(body, 'dependencies')) { const p = pep508(req); if (p) out.set(`dependencies:${p[0]}`, p[1]); }
    } else if (section === 'project.optional-dependencies' || section === 'dependency-groups') {
      const re = /^\s*([A-Za-z0-9_-]+)\s*=\s*\[([\s\S]*?)\]/gm;
      for (const m of body.matchAll(re)) {
        for (const x of m[2].matchAll(/["']([^"']+)["']/g)) { const p = pep508(x[1]); if (p) out.set(`${m[1]}:${p[0]}`, p[1]); }
      }
    } else if (/^tool\.poetry(\.group\.[^.]+)?\.(dev-)?dependencies$/.test(section)) {
      const scope = section.replace(/^tool\.poetry\./, '');
      for (const [k, v] of tomlKeyValues(body)) if (k !== 'python') out.set(`${scope}:${k.toLowerCase()}`, v);
    }
  }
  return out;
});

export const parseRequirements = safe((s) => {
  const out = new Map();
  for (const raw of s.split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line || line.startsWith('-')) continue;
    const p = pep508(line);
    if (p) out.set(`requirements:${p[0]}`, p[1]);
  }
  return out;
});

export const parseGoMod = safe((s) => {
  const out = new Map();
  const add = (line) => {
    const m = line.replace(/\/\/.*/, '').trim().match(/^(\S+)\s+(v\S+)/);
    if (m) out.set(`${/indirect/.test(line) ? 'indirect' : 'require'}:${m[1]}`, m[2]);
  };
  for (const block of s.matchAll(/^require\s*\(([\s\S]*?)^\)/gm)) for (const l of block[1].split('\n')) add(l);
  for (const m of s.matchAll(/^require\s+([^(\s].*)$/gm)) add(m[1]);
  return out;
});

export const parsePom = safe((s) => {
  const out = new Map();
  const props = {};
  for (const m of s.matchAll(/<properties>([\s\S]*?)<\/properties>/g)) {
    for (const p of m[1].matchAll(/<([\w.-]+)>([^<]*)<\/\1>/g)) props[p[1]] = p[2].trim();
  }
  for (const m of s.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const g = m[1].match(/<groupId>([^<]+)<\/groupId>/)?.[1]?.trim();
    const a = m[1].match(/<artifactId>([^<]+)<\/artifactId>/)?.[1]?.trim();
    let v = m[1].match(/<version>([^<]+)<\/version>/)?.[1]?.trim() || '(managed)';
    const sc = m[1].match(/<scope>([^<]+)<\/scope>/)?.[1]?.trim() || 'compile';
    v = v.replace(/\$\{([^}]+)\}/g, (_, k) => props[k] ?? `\${${k}}`);
    if (g && a) out.set(`${sc}:${g}:${a}`, v);
  }
  return out;
});

export const parseGradle = safe((s) => {
  const out = new Map();
  const re = /^\s*(implementation|api|compileOnly|runtimeOnly|testImplementation|testRuntimeOnly|kapt|annotationProcessor)\s*\(?\s*["']([^:"']+):([^:"']+):?([^"']*)["']/gm;
  for (const m of s.matchAll(re)) out.set(`${m[1]}:${m[2]}:${m[3]}`, m[4] || '*');
  return out;
});

export const parseCsproj = safe((s) => {
  const out = new Map();
  for (const m of s.matchAll(/<(PackageReference|PackageVersion)\s+([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/g)) {
    const attrs = m[2];
    const name = attrs.match(/(?:Include|Update)\s*=\s*"([^"]+)"/)?.[1];
    const v = attrs.match(/Version\s*=\s*"([^"]+)"/)?.[1] || m[4]?.match(/<Version>([^<]+)<\/Version>/)?.[1] || '*';
    if (name) out.set(`package:${name}`, v);
  }
  return out;
});

export const parseCargo = safe((s) => {
  const out = new Map();
  for (const { section, body } of tomlSections(s)) {
    const m = section.match(/^(?:target\.[^.]+\.)?((?:dev-|build-)?dependencies|workspace\.dependencies)$/);
    if (m) for (const [k, v] of tomlKeyValues(body)) out.set(`${m[1]}:${k}`, v);
  }
  return out;
});

export const parseGemfile = safe((s) => {
  const out = new Map();
  for (const m of s.matchAll(/^\s*gem\s+["']([^"']+)["'](?:\s*,\s*["']([^"']+)["'])?/gm)) out.set(`gem:${m[1]}`, m[2] || '*');
  return out;
});

/**
 * Compare two dependency maps.
 * @returns {{ added: object[], removed: object[], changed: object[] }}
 */
export function diffDeps(before, after) {
  const added = [];
  const removed = [];
  const changed = [];
  const split = (k) => { const i = k.indexOf(':'); return { scope: k.slice(0, i), name: k.slice(i + 1) }; };
  for (const [k, v] of after) {
    if (!before.has(k)) added.push({ ...split(k), version: v });
    else if (before.get(k) !== v) changed.push({ ...split(k), from: before.get(k), to: v, kind: bumpKind(before.get(k), v) });
  }
  for (const [k, v] of before) if (!after.has(k)) removed.push({ ...split(k), version: v });
  const sort = (a, b) => (a.name + a.scope).localeCompare(b.name + b.scope);
  return { added: added.sort(sort), removed: removed.sort(sort), changed: changed.sort(sort) };
}

/** Classify a version change as major/minor/patch/other (best-effort semver). */
export function bumpKind(from, to) {
  const v = (s) => (String(s).match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/) || []).slice(1, 4).map((x) => Number(x || 0));
  const a = v(from);
  const b = v(to);
  if (a.length < 3 || b.length < 3 || Number.isNaN(a[0]) || Number.isNaN(b[0])) return 'other';
  for (let i = 0; i < 3; i++) {
    if (b[i] > a[i]) return ['major', 'minor', 'patch'][i];
    if (b[i] < a[i]) return 'downgrade';
  }
  return 'other';
}

/** @type {{ name: string, ecosystem: string, match: (p: string) => boolean, parse: (s: string) => Map<string,string> }[]} */
export const MANIFESTS = [
  { name: 'package.json', ecosystem: 'npm', match: (p) => base(p) === 'package.json', parse: parsePackageJson },
  { name: 'composer.json', ecosystem: 'composer', match: (p) => base(p) === 'composer.json', parse: parseComposer },
  { name: 'pyproject.toml', ecosystem: 'pypi', match: (p) => base(p) === 'pyproject.toml', parse: parsePyproject },
  { name: 'requirements.txt', ecosystem: 'pypi', match: (p) => /^requirements([-_.\w]*)\.(txt|in)$/.test(base(p)), parse: parseRequirements },
  { name: 'go.mod', ecosystem: 'go', match: (p) => base(p) === 'go.mod', parse: parseGoMod },
  { name: 'pom.xml', ecosystem: 'maven', match: (p) => base(p) === 'pom.xml', parse: parsePom },
  { name: 'build.gradle', ecosystem: 'maven', match: (p) => /^build\.gradle(\.kts)?$/.test(base(p)), parse: parseGradle },
  { name: '*.csproj', ecosystem: 'nuget', match: (p) => /\.(csproj|fsproj|vbproj)$/.test(p) || base(p) === 'Directory.Packages.props', parse: parseCsproj },
  { name: 'Cargo.toml', ecosystem: 'cargo', match: (p) => base(p) === 'Cargo.toml', parse: parseCargo },
  { name: 'Gemfile', ecosystem: 'rubygems', match: (p) => base(p) === 'Gemfile', parse: parseGemfile },
];
