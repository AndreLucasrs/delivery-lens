// Group paths into "modules" (top-level dir, or two levels for monorepo containers).

const CONTAINERS = new Set(['apps', 'packages', 'services', 'libs', 'lib', 'modules', 'src', 'cmd', 'internal', 'pkg', 'crates', 'components', 'plugins', 'projects', 'tools']);

export function moduleOf(path) {
  const parts = path.replace(/\/$/, '').split('/');
  if (path === './') return '(root)';
  if (parts.length === 1) return '(root)';
  if (CONTAINERS.has(parts[0]) && parts.length > 2) return `${parts[0]}/${parts[1]}`;
  return parts[0];
}

/** Language label from extension, used for colour hints and the change map. */
export function languageOf(path) {
  const ext = (path.match(/\.([^./]+)$/) || [])[1]?.toLowerCase();
  const map = {
    ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript', cts: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
    py: 'Python', go: 'Go', java: 'Java', kt: 'Kotlin', cs: 'C#', rs: 'Rust', rb: 'Ruby', php: 'PHP', swift: 'Swift',
    sql: 'SQL', prisma: 'Prisma', md: 'Markdown', json: 'JSON', yml: 'YAML', yaml: 'YAML', toml: 'TOML', tf: 'Terraform',
    css: 'CSS', scss: 'CSS', html: 'HTML', vue: 'Vue', svelte: 'Svelte', sh: 'Shell', xml: 'XML',
  };
  if (/(^|\/)Dockerfile/.test(path)) return 'Docker';
  return map[ext] || (ext ? ext.toUpperCase() : 'other');
}

/** Rough role of a file, used for colouring and grouping hints. */
export function roleOf(path) {
  if (/(^|\/)(__tests__|tests?|spec|e2e)\/|\.(test|spec)\.[^/]+$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$/.test(path)) return 'test';
  if (/\.(md|mdx|rst|adoc|txt)$/i.test(path) || /(^|\/)docs?\//.test(path)) return 'docs';
  return 'code';
}
