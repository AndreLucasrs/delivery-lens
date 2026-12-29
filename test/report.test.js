import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { extract } from '../src/extract/index.js';
import { render } from '../src/render/index.js';
import { validateExcalidraw } from '../src/render/excalidraw.js';
import { buildFixtureRepo } from './fixture-repo.js';
import { tempDir } from './helpers.js';

const NARRATIVE = fileURLToPath(new URL('../examples/narrative.example.json', import.meta.url));
const CONTEXT = fileURLToPath(new URL('../examples/factory-job', import.meta.url));
const BIN = fileURLToPath(new URL('../bin/delivery-lens.js', import.meta.url));
let fx; let ex; let out; let result; let html;

before(async () => {
  fx = buildFixtureRepo();
  ex = await extract({ repo: fx.repo.dir, base: fx.base, head: fx.head, provider: 'none' });
  out = tempDir('dl-out-');
  result = render({ extraction: ex, narrative: NARRATIVE, context: CONTEXT, outDir: out });
  html = readFileSync(result.reportPath, 'utf8');
});
after(() => { fx.repo.cleanup(); rmSync(out, { recursive: true, force: true }); });

/** All attribute values for src/href/xlink:href, @import and url() in the document. */
function externalRefs(doc) {
  const refs = [];
  for (const m of doc.matchAll(/<(\w+)\b[^>]*?\s(src|href|xlink:href|action|poster|srcset)\s*=\s*"([^"]*)"/gi)) refs.push({ tag: m[1].toLowerCase(), attr: m[2], value: m[3] });
  for (const m of doc.matchAll(/@import\s+(?:url\()?['"]?([^'")\s;]+)/gi)) refs.push({ tag: 'css', attr: '@import', value: m[1] });
  for (const m of doc.matchAll(/url\(\s*['"]?([^'")]+)/gi)) refs.push({ tag: 'css', attr: 'url()', value: m[1] });
  return refs;
}

test('HTML is self-contained: no external resources (only content links)', () => {
  assert.ok(!/<link\b/i.test(html), 'no <link>');
  assert.ok(!/<script\b[^>]*\bsrc=/i.test(html), 'no external scripts');
  assert.ok(!/<(img|iframe|video|audio|source|embed|object)\b/i.test(html), 'no embedded external media');
  for (const r of externalRefs(html)) {
    if (/^https?:/i.test(r.value) || r.value.startsWith('//')) {
      assert.equal(r.tag, 'a', `external ${r.attr} on <${r.tag}>: ${r.value}`);
    } else if (r.attr === 'url()') {
      assert.ok(r.value.startsWith('#'), `css url(${r.value}) must be a local fragment`);
    } else {
      assert.ok(r.value.startsWith('#') || r.value.startsWith('data:'), `${r.attr}=${r.value.slice(0, 40)}`);
    }
  }
});

test('report has every section and both themes', () => {
  for (const id of ['rvd', 'map', 'arch', 'systems', 'flows', 'timeline', 'risks', 'files']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.includes('prefers-color-scheme:dark'));
  assert.ok(html.includes('name="viewport"'));
  assert.ok(html.includes('<svg'), 'inline SVG diagrams');
});

test('inferred content carries the inferred badge; facts carry extracted', () => {
  assert.ok(html.includes('badge-inferred'));
  assert.ok(html.includes('badge-extracted'));
  assert.ok(html.includes('badge-factory'));
  const flows = html.slice(html.indexOf('id="flows"'), html.indexOf('id="timeline"'));
  assert.ok(flows.includes('badge-inferred'));
  assert.ok(!flows.includes('badge-extracted'), 'flows section is inferred only');
});

test('systems tables show extracted facts', () => {
  assert.ok(html.includes('/orders'));
  assert.ok(html.includes('zod'));
  assert.ok(html.includes('github-actions') && html.includes('bitbucket-pipelines') && html.includes('azure-pipelines') && html.includes('gitlab-ci') && html.includes('gitea-actions'));
  assert.ok(html.includes('ORDERS_QUEUE_URL'));
});

test('factory timeline shows rounds, gate results and verdicts', () => {
  const tl = html.slice(html.indexOf('id="timeline"'), html.indexOf('id="risks"'));
  assert.ok(tl.includes('gate-fail') && tl.includes('gate-pass'));
  assert.ok(tl.includes('v-changes') && tl.includes('v-approve'));
});

test('one valid .excalidraw per diagram', () => {
  const files = readdirSync(join(out, 'diagrams')).sort();
  assert.deepEqual(files, ['architecture.excalidraw', 'file-graph.excalidraw', 'flow-place-order.excalidraw', 'flowchart-order-validation.excalidraw', 'timeline.excalidraw']);
  for (const f of files) {
    const doc = JSON.parse(readFileSync(join(out, 'diagrams', f), 'utf8'));
    assert.deepEqual(validateExcalidraw(doc), [], f);
  }
});

test('narrative text is escaped (no HTML injection)', () => {
  const bad = JSON.parse(readFileSync(NARRATIVE, 'utf8'));
  bad.summary.delivered = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  bad.risks[0].title = '"><svg onload=alert(3)>';
  const d = tempDir('dl-xss-');
  try {
    const p = join(d, 'n.json');
    writeFileSync(p, JSON.stringify(bad));
    const r = render({ extraction: ex, narrative: p, outDir: d });
    const h = readFileSync(r.reportPath, 'utf8');
    assert.ok(!h.includes('<script>alert'));
    assert.ok(!h.includes('<img src=x'));
    assert.ok(!h.includes('<svg onload'));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('works without narrative and context (sections degrade)', () => {
  const d = tempDir('dl-min-');
  try {
    const r = render({ extraction: ex, outDir: d, lang: 'en' });
    const h = readFileSync(r.reportPath, 'utf8');
    assert.ok(!h.includes('id="timeline"'));
    assert.ok(h.includes('No narrative.json'));
    assert.equal(r.diagrams.length, 2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('CLI: invalid narrative exits 2 with readable errors', () => {
  const d = tempDir('dl-cli-');
  try {
    writeFileSync(join(d, 'extraction.json'), JSON.stringify(ex));
    writeFileSync(join(d, 'bad.json'), JSON.stringify({ version: '1', summary: {}, flows: [{ id: 'f', title: 't', participants: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], steps: [{ from: 'a', to: 'zz', message: 'm' }] }] }));
    let err;
    try { execFileSync(process.execPath, [BIN, 'render', '--extraction', join(d, 'extraction.json'), '--narrative', join(d, 'bad.json')], { stdio: 'pipe' }); } catch (e) { err = e; }
    assert.equal(err.status, 2);
    const msg = String(err.stderr);
    assert.match(msg, /\$\.summary: missing required property "delivered"/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('CLI: run writes extraction, report and diagrams', () => {
  const d = tempDir('dl-run-');
  try {
    const stdout = execFileSync(process.execPath, [BIN, 'run', '--repo', fx.repo.dir, '--base', fx.base, '--head', fx.head, '--provider', 'none', '--out-dir', d, '--narrative', NARRATIVE], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const lines = stdout.trim().split('\n');
    assert.ok(lines[0].endsWith('extraction.json'));
    assert.ok(lines[1].endsWith('report.html'));
    assert.equal(lines.filter((l) => l.endsWith('.excalidraw')).length, 4);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('phone width (390 px): CSS stacks data tables, wraps treemap labels, keeps diagram scroll', async () => {
  const { STYLE, SCRIPT } = await import('../src/render/assets.js');
  const phone = STYLE.match(/@media \(max-width:560px\)\{([\s\S]*?)\n\}/);
  assert.ok(phone, 'a phone media query exists');
  for (const rule of ['table.stack thead', 'table.stack td::before{content:attr(data-label)', '.tm-f span,.tm-ml{white-space:normal', 'overflow-wrap:anywhere']) assert.ok(phone[1].includes(rule), `phone CSS has ${rule}`);
  assert.match(STYLE, /\.dscroll\{overflow:auto/, 'diagrams scroll inside their own box');
  assert.match(STYLE, /\.toc\{[^}]*overflow-x:auto/, 'the nav scrolls on its own');
  assert.match(STYLE, /pre\.kv\{white-space:pre-wrap/, 'card JSON wraps');
  assert.match(SCRIPT, /FIT_MAX_SHRINK=1\.6/, 'auto-fit only when text stays legible');
  // Every data table (all but the diff table) stacks, and every cell has a label.
  const tables = [...html.matchAll(/<table class="([^"]*)">([\s\S]*?)<\/table>/g)];
  assert.ok(tables.length >= 4);
  for (const [, cls, body] of tables) {
    if (cls === 'dtable') continue;
    assert.match(cls, /\bstack\b/);
    const tds = body.match(/<td\b[^>]*>/g) || [];
    assert.ok(tds.every((td) => /data-label="/.test(td)), `every cell labelled in table.${cls}`);
  }
  assert.ok(!/<table>/.test(html), 'no unstyled tables');
});

test('stackTable labels cells by column, honouring colspan', async () => {
  const { stackTable } = await import('../src/render/report.js');
  const t = stackTable(['A', 'B', 'C', 'D'], ['<tr><td>1</td><td colspan="2" class="x">2</td><td>3</td></tr>']);
  assert.match(t, /<td data-label="A">1<\/td><td colspan="2" class="x" data-label="B">2<\/td><td data-label="D">3<\/td>/);
});
