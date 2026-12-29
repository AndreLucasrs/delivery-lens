import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { extract } from '../src/extract/index.js';
import { buildFixtureRepo } from './fixture-repo.js';
import { makeRepo, noExec } from './helpers.js';

let fx;
let ex;
before(async () => {
  fx = buildFixtureRepo();
  ex = await extract({ repo: fx.repo.dir, base: fx.base, head: fx.head, provider: 'none' });
});
after(() => fx.repo.cleanup());

const file = (p) => ex.files.find((f) => f.path === p);

test('range and stats', () => {
  assert.equal(ex.range.base, fx.base);
  assert.equal(ex.range.head, fx.head);
  assert.equal(ex.range.baseReason, 'explicit');
  assert.equal(ex.commits.length, 1);
  assert.equal(ex.stats.files, ex.files.length);
  assert.ok(ex.stats.additions > 0);
});

test('statuses: rename, deletion, binary, addition', () => {
  const ren = file('docs/architecture.md');
  assert.equal(ren.status, 'renamed');
  assert.equal(ren.oldPath, 'docs/old-notes.md');
  assert.equal(file('src/legacy.js').status, 'deleted');
  assert.equal(file('src/legacy.js').deletions, 1);
  const bin = file('assets/logo.png');
  assert.equal(bin.binary, true);
  assert.equal(bin.status, 'modified');
  assert.equal(bin.additions, 0);
  assert.equal(file('src/feature.ts').status, 'added');
  assert.equal(file('test/feature.test.js').role, 'test');
  assert.ok(!ex.diffs['assets/logo.png'], 'no inline diff for binaries');
  assert.ok(ex.diffs['server/routes.js'].hunks.length > 0);
});

test('every item is marked source: extracted', () => {
  for (const f of ex.files) assert.equal(f.source, 'extracted');
  for (const list of Object.values(ex.systems)) for (const item of list) assert.equal(item.source, 'extracted');
  for (const m of ex.modules) assert.equal(m.source, 'extracted');
  assert.equal(ex.importGraph.source, 'extracted');
});

test('modules group by top-level dir', () => {
  const names = ex.modules.map((m) => m.name);
  for (const n of ['src', 'server', 'prisma', 'svc', 'gosvc', '(root)', '.github', 'docs']) assert.ok(names.includes(n), `module ${n}`);
});

test('dependencies: npm added/removed/bumped', () => {
  const npm = ex.systems.dependencies.find((d) => d.file === 'package.json');
  assert.deepEqual(npm.added.map((d) => d.name), ['zod']);
  assert.deepEqual(npm.removed.map((d) => d.name), ['old-lib']);
  const bumps = Object.fromEntries(npm.changed.map((d) => [d.name, d]));
  assert.equal(bumps['left-pad'].from, '^1.0.0');
  assert.equal(bumps['left-pad'].to, '^1.3.0');
  assert.equal(bumps['left-pad'].kind, 'minor');
  assert.equal(bumps.vitest.kind, 'major');
});

test('dependencies: pyproject and go.mod', () => {
  const py = ex.systems.dependencies.find((d) => d.file === 'svc/pyproject.toml');
  assert.deepEqual(py.added.map((d) => d.name), ['httpx']);
  assert.deepEqual(py.removed.map((d) => d.name), ['requests']);
  assert.deepEqual(py.changed.map((d) => [d.name, d.from, d.to]), [['fastapi', '>=0.100', '>=0.110']]);
  const go = ex.systems.dependencies.find((d) => d.file === 'gosvc/go.mod');
  assert.deepEqual(go.added.map((d) => d.name), ['github.com/google/uuid']);
  assert.deepEqual(go.changed.map((d) => [d.name, d.kind]), [['github.com/gin-gonic/gin', 'minor']]);
});

test('API routes: express, fastapi, go', () => {
  const r = (m, p) => ex.systems.api.find((x) => x.method === m && x.path === p);
  assert.equal(r('POST', '/orders').change, 'added');
  assert.equal(r('GET', '/healthz').change, 'added');
  assert.equal(r('GET', '/health').change, 'removed');
  assert.equal(r('GET', '/orders/{order_id}').framework, 'fastapi/flask');
  assert.equal(r('ANY', '/ping').framework, 'go');
  assert.ok(r('POST', '/orders').line > 0);
});

test('database: prisma diff and SQL migration', () => {
  const prisma = ex.systems.database.find((d) => d.kind === 'prisma-schema');
  const ops = prisma.operations.map((o) => `${o.op}:${o.target}`);
  assert.ok(ops.includes('add model:Order'));
  assert.ok(ops.includes('add field:User'));
  const mig = ex.systems.database.find((d) => d.kind === 'migration');
  assert.equal(mig.file, 'prisma/migrations/20240101000000_orders/migration.sql');
  const mops = mig.operations.map((o) => `${o.op}:${o.target}`);
  assert.ok(mops.includes('create table:Order'), mops.join());
  assert.ok(mops.includes('add column:User'), mops.join());
  assert.ok(mops.includes('create index:Order'), mops.join());
});

test('infra: docker, compose, terraform, k8s and CI for every provider', () => {
  const kinds = Object.fromEntries(ex.systems.infra.map((i) => [i.file, i]));
  assert.equal(kinds.Dockerfile.kind, 'docker');
  assert.ok(kinds.Dockerfile.added.includes('FROM node:24-alpine'));
  assert.deepEqual(kinds['docker-compose.yml'].added, ['api', 'db']);
  assert.deepEqual(kinds['infra/main.tf'].added, ['resource.aws_s3_bucket.assets']);
  assert.deepEqual(kinds['k8s/deployment.yaml'].added, ['Deployment/shop-api']);
  const ci = ex.systems.infra.filter((i) => i.kind === 'ci');
  const providers = Object.fromEntries(ci.map((c) => [c.provider, c]));
  assert.deepEqual(Object.keys(providers).sort(), ['azure-pipelines', 'bitbucket-pipelines', 'gitea-actions', 'github-actions', 'gitlab-ci']);
  assert.deepEqual(providers['github-actions'].added, ['lint', 'test']);
  assert.deepEqual(providers['gitlab-ci'].added, ['unit']);
  assert.ok(providers['azure-pipelines'].added.includes('job:Test'));
  assert.deepEqual(providers['bitbucket-pipelines'].added, ['Test']);
  assert.deepEqual(providers['gitea-actions'].added, ['build']);
});

test('config: env var names only, never values', () => {
  const env = ex.systems.config.find((c) => c.file === '.env.example');
  assert.deepEqual(env.keysAdded, ['ORDERS_QUEUE_URL']);
  const json = JSON.stringify(ex.systems.config);
  assert.ok(!json.includes('amqp://'), 'env values must not leak into systems');
});

test('import graph: JS/TS, Python, Go edges', () => {
  const has = (a, b) => ex.importGraph.edges.some((e) => e.from === a && e.to === b);
  assert.ok(has('src/index.js', 'src/feature.ts'), 'extensionless TS import');
  assert.ok(has('src/feature.ts', 'src/util.js'));
  assert.ok(has('svc/app/main.py', 'svc/app/orders.py'), 'relative python import');
  assert.ok(has('gosvc/main.go', 'gosvc/handlers/'), 'go package import');
  const n = ex.importGraph.nodes.find((x) => x.id === 'src/util.js');
  assert.equal(n.changed, false, 'unchanged neighbour is context');
});

test('extraction is deterministic', async () => {
  const again = await extract({ repo: fx.repo.dir, base: fx.base, head: fx.head, provider: 'none' });
  assert.deepEqual(again, ex);
});

test('--worktree includes uncommitted and untracked changes', async () => {
  const r = makeRepo();
  try {
    r.write('a.js', 'export const a = 1;\n');
    r.commit('init');
    r.write('a.js', 'export const a = 2;\n').write('new-file.js', "import { a } from './a.js';\n");
    const w = await extract({ repo: r.dir, base: 'HEAD', worktree: true, provider: 'none' });
    assert.equal(w.range.head, 'WORKTREE');
    assert.deepEqual(w.files.map((f) => [f.path, f.status]), [['a.js', 'modified'], ['new-file.js', 'added']]);
    assert.ok(w.importGraph.edges.some((e) => e.from === 'new-file.js' && e.to === 'a.js'));
  } finally { r.cleanup(); }
});

test('default base = merge-base with the remote default branch', async () => {
  const r = makeRepo();
  try {
    r.write('a.txt', '1\n');
    const main = r.commit('init');
    r.git('update-ref', 'refs/remotes/origin/main', main);
    r.git('checkout', '-q', '-b', 'feature/42-thing');
    r.write('b.txt', '2\n');
    r.commit('feat: b');
    r.write('c.txt', '3\n');
    r.commit('feat: c');
    const d = await extract({ repo: r.dir, provider: 'none' });
    assert.equal(d.range.base, main);
    assert.match(d.range.baseReason, /merge-base/);
    assert.equal(d.files.length, 2);
    assert.deepEqual(d.workItemRefs, ['#42']);
  } finally { r.cleanup(); }
});

test('remote URL credentials are stripped and provider detected', async () => {
  const r = makeRepo();
  try {
    r.write('a.txt', '1\n');
    r.commit('init');
    r.write('a.txt', '2\n');
    r.commit('two');
    r.git('remote', 'add', 'origin', 'https://user:s3cr3t-token@gitlab.example.com/group/sub/proj.git');
    const d = await extract({ repo: r.dir, base: 'HEAD~1', exec: noExec });
    assert.equal(d.repo.provider, 'gitlab');
    assert.equal(d.repo.remote, 'https://gitlab.example.com/group/sub/proj.git');
    assert.ok(!JSON.stringify(d).includes('s3cr3t-token'));
    assert.equal(d.provider.available, false);
    assert.equal(d.provider.reason, 'cli-missing');
  } finally { r.cleanup(); }
});

test('bad revisions fail with a clear message', async () => {
  await assert.rejects(extract({ repo: fx.repo.dir, base: 'does-not-exist', provider: 'none' }), /Cannot resolve base revision "does-not-exist"/);
});
