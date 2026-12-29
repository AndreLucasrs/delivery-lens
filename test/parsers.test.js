import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePom, parseCsproj, parseCargo, parsePyproject, parseRequirements, parseGradle, parseGoMod, diffDeps, bumpKind, manifestFor } from '../src/extract/manifests.js';
import { matchRoute, fileRoute, sqlOperations, codeMigrationOperations, ciJobs, detectInfra, isSensitivePath, detectDb } from '../src/extract/systems.js';
import { parseUnifiedDiff } from '../src/extract/diff.js';
import { parseImports, makeResolver } from '../src/extract/imports.js';
import { moduleOf } from '../src/extract/modules.js';

test('pom.xml with property versions and scopes', () => {
  const m = parsePom(`<project><properties><jackson.version>2.17.0</jackson.version></properties><dependencies>
    <dependency><groupId>com.fasterxml.jackson.core</groupId><artifactId>jackson-databind</artifactId><version>\${jackson.version}</version></dependency>
    <dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version><scope>test</scope></dependency>
  </dependencies></project>`);
  assert.equal(m.get('compile:com.fasterxml.jackson.core:jackson-databind'), '2.17.0');
  assert.equal(m.get('test:junit:junit'), '4.13.2');
});

test('csproj PackageReference (attribute and element forms)', () => {
  const m = parseCsproj('<Project><ItemGroup><PackageReference Include="Serilog" Version="3.1.1" /><PackageReference Include="Dapper"><Version>2.1.0</Version></PackageReference></ItemGroup></Project>');
  assert.equal(m.get('package:Serilog'), '3.1.1');
  assert.equal(m.get('package:Dapper'), '2.1.0');
});

test('Cargo.toml tables and inline tables', () => {
  const m = parseCargo('[package]\nname="x"\n[dependencies]\nserde = { version = "1.0", features = ["derive"] }\ntokio = "1.37"\n[dev-dependencies]\ninsta = "1"\n');
  assert.equal(m.get('dependencies:serde'), '1.0');
  assert.equal(m.get('dependencies:tokio'), '1.37');
  assert.equal(m.get('dev-dependencies:insta'), '1');
});

test('poetry, requirements, gradle, go.mod single-line require', () => {
  const p = parsePyproject('[tool.poetry.dependencies]\npython = "^3.12"\nDjango = "^5.0"\n[tool.poetry.group.dev.dependencies]\npytest = "^8"\n');
  assert.equal(p.get('dependencies:django'), '^5.0');
  assert.equal(p.get('group.dev.dependencies:pytest'), '^8');
  assert.ok(!p.has('dependencies:python'));
  assert.equal(parseRequirements('# c\nrequests==2.31.0\n-r base.txt\nuvicorn[standard]>=0.29\n').get('requirements:uvicorn'), '>=0.29');
  assert.equal(parseGradle("dependencies {\n  implementation 'org.slf4j:slf4j-api:2.0.13'\n}\n").get('implementation:org.slf4j:slf4j-api'), '2.0.13');
  assert.equal(parseGoMod('module x\nrequire github.com/a/b v1.2.3\n').get('require:github.com/a/b'), 'v1.2.3');
});

test('broken manifests yield empty maps instead of throwing', () => {
  assert.equal(manifestFor('a/package.json').parse('{nope').size, 0);
  assert.equal(manifestFor('pom.xml').parse(null).size, 0);
});

test('diffDeps and bumpKind', () => {
  const d = diffDeps(new Map([['d:a', '1.0.0'], ['d:b', '1.0.0']]), new Map([['d:a', '2.0.0'], ['d:c', '1.0.0']]));
  assert.deepEqual(d.added.map((x) => x.name), ['c']);
  assert.deepEqual(d.removed.map((x) => x.name), ['b']);
  assert.equal(d.changed[0].kind, 'major');
  assert.equal(bumpKind('1.2.3', '1.2.4'), 'patch');
  assert.equal(bumpKind('2.0.0', '1.9.0'), 'downgrade');
  assert.equal(bumpKind('latest', 'next'), 'other');
});

test('route regexes across frameworks', () => {
  const cases = [
    ["router.get('/users/:id', h)", 'GET', '/users/:id', 'express/fastify'],
    ["fastify.post<{ Body: X }>('/items', opts, h)", 'POST', '/items', 'express/fastify'],
    ["fastify.route({ method: 'PUT', url: '/items/:id', handler })", 'PUT', '/items/:id', 'fastify'],
    ['@router.delete("/items/{id}")', 'DELETE', '/items/{id}', 'fastapi/flask'],
    ['@bp.route("/login")', 'ANY', '/login', 'fastapi/flask'],
    ['@GetMapping("/accounts")', 'GET', '/accounts', 'spring'],
    ['@RequestMapping(value = "/api/v1")', 'ANY', '/api/v1', 'spring'],
    ['[HttpPost("orders")]', 'POST', 'orders', 'aspnet'],
    ['app.MapGet("/todos", () => {})', 'GET', '/todos', 'aspnet'],
    ['r.GET("/ping", ping)', 'GET', '/ping', 'go'],
    ["@Get(':id')", 'GET', ':id', 'nestjs'],
  ];
  for (const [line, method, path, fw] of cases) {
    const m = matchRoute(line);
    assert.ok(m, line);
    assert.deepEqual([m.method, m.path, m.framework], [method, path, fw], line);
  }
  assert.equal(matchRoute("cache.get('key')"), null, 'non-path first arg is ignored');
  assert.equal(matchRoute('resp, _ := http.Get("https://example.invalid")'), null);
});

test('file-system routes (Next.js, SvelteKit)', () => {
  assert.deepEqual(fileRoute('apps/web/app/api/orders/[id]/route.ts'), { method: 'ANY', path: '/api/orders/[id]', framework: 'next-app-router' });
  assert.equal(fileRoute('pages/api/health.ts').path, '/api/health');
  assert.equal(fileRoute('src/routes/api/items/+server.ts').framework, 'sveltekit');
  assert.equal(fileRoute('src/app/page.tsx'), null);
});

test('SQL and code migrations', () => {
  const ops = sqlOperations('CREATE TABLE IF NOT EXISTS public.users (id int);\nALTER TABLE users DROP COLUMN legacy;\nDROP INDEX idx_old;\nCREATE EXTENSION IF NOT EXISTS vector;');
  assert.deepEqual(ops.map((o) => `${o.op}:${o.target}`).sort(), ['create extension:vector', 'create table:public.users', 'drop column:users', 'drop index:idx_old']);
  const alembic = codeMigrationOperations("op.create_table('invoices', sa.Column('id'))\nop.add_column('users', sa.Column('phone', sa.String()))");
  assert.ok(alembic.some((o) => o.op === 'create table' && o.target === 'invoices'));
  assert.ok(alembic.some((o) => o.op === 'add column' && o.target === 'users' && o.detail === 'phone'));
  const django = codeMigrationOperations("migrations.AddField(model_name='order', name='status', field=models.CharField())");
  assert.equal(django[0].op, 'add field');
  const knex = codeMigrationOperations("await knex.schema.createTable('carts', t => {})");
  assert.equal(knex[0].target, 'carts');
});

test('ORM model detection', () => {
  const d = detectDb('app/models.py', 'modified', 'x', 'class Order(models.Model):\n  pass\n', [{ text: 'class Order(models.Model):', line: 1 }], []);
  assert.equal(d.kind, 'orm-model');
  assert.equal(d.operations[0].target, 'Order');
});

test('CI job parsing per provider', () => {
  assert.deepEqual(ciJobs('jenkins', "stage('Build') { }\nstage(\"Deploy\") {}"), ['Build', 'Deploy']);
  assert.deepEqual(ciJobs('circleci', 'version: 2.1\njobs:\n  build:\n    docker: []\n'), ['build']);
  assert.equal(detectInfra('.forgejo/workflows/x.yml', 'added', null, 'jobs:\n  a:\n').provider, 'forgejo-actions');
  assert.equal(detectInfra('ci/azure-pipelines.release.yml', 'added', null, '').provider, 'azure-pipelines');
  assert.equal(detectInfra('charts/api/Chart.yaml', 'added', null, 'name: api').kind, 'helm');
});

test('sensitive paths never get inline diffs', () => {
  for (const p of ['.env', 'config/.env.local', 'certs/server.key', 'id_rsa', 'deploy/secrets.yaml']) assert.ok(isSensitivePath(p), p);
  for (const p of ['.env.example', 'src/env.ts', 'docs/handling.md']) assert.ok(!isSensitivePath(p), p);
});

test('unified diff parser: line numbers, renames, deletions', () => {
  const text = [
    'diff --git a/a.js b/a.js', 'index 1..2 100644', '--- a/a.js', '+++ b/a.js', '@@ -1,3 +1,3 @@', ' keep', '-old', '+new', ' end',
    'diff --git a/x.md b/y.md', 'similarity index 90%', 'rename from x.md', 'rename to y.md', '--- a/x.md', '+++ b/y.md', '@@ -5 +5 @@', '--- not a header', '+++ not a header either',
    'diff --git a/gone.txt b/gone.txt', 'deleted file mode 100644', '--- a/gone.txt', '+++ /dev/null', '@@ -1 +0,0 @@', '-bye',
  ].join('\n');
  const files = parseUnifiedDiff(text);
  const a = files.get('a.js');
  assert.deepEqual(a.hunks[0].lines.map((l) => [l.t, l.oldNo, l.newNo]), [[' ', 1, 1], ['-', 2, null], ['+', null, 2], [' ', 3, 3]]);
  const y = files.get('y.md');
  assert.equal(y.oldPath, 'x.md');
  assert.deepEqual(y.hunks[0].lines.map((l) => l.t + l.text), ['--- not a header', '+++ not a header either']);
  assert.equal(files.get('gone.txt').hunks[0].lines[0].text, 'bye');
});

test('import parsing and resolution', () => {
  const js = parseImports('a.ts', "import x from './x';\nimport type { T } from '../t.js';\nexport * from './re';\nconst y = require('./y');\nconst z = await import('./z');");
  assert.deepEqual(js.sort(), ['../t.js', './re', './x', './y', './z']);
  const py = parseImports('pkg/a.py', 'from . import helpers\nfrom ..core.models import User\nimport os, pkg.util\n');
  assert.ok(py.includes('.helpers') && py.includes('..core.models') && py.includes('pkg.util'));
  const files = ['packages/ui/package.json', 'packages/ui/src/index.ts', 'apps/web/src/lib/a.ts', 'apps/web/src/page.tsx', 'pkg/util.py', 'pkg/core/models.py', 'pkg/sub/a.py'];
  const resolve = makeResolver(files, new Map([['packages/ui/package.json', '{"name":"@acme/ui"}']]));
  assert.equal(resolve('apps/web/src/page.tsx', '@acme/ui'), 'packages/ui/src/index.ts');
  assert.equal(resolve('apps/web/src/page.tsx', '@/lib/a'), 'apps/web/src/lib/a.ts');
  assert.equal(resolve('apps/web/src/page.tsx', 'react'), null);
  assert.equal(resolve('pkg/sub/a.py', '..core.models'), 'pkg/core/models.py');
  assert.equal(resolve('pkg/sub/a.py', 'pkg.util'), 'pkg/util.py');
});

test('moduleOf handles monorepo containers', () => {
  assert.equal(moduleOf('apps/api/src/server.ts'), 'apps/api');
  assert.equal(moduleOf('packages/domain/index.ts'), 'packages/domain');
  assert.equal(moduleOf('src/a.ts'), 'src');
  assert.equal(moduleOf('README.md'), '(root)');
  assert.equal(moduleOf('internal/auth/token.go'), 'internal/auth');
});
