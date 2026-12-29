import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DENSE_EDGES, isDense, aggregateEdges, parentKey, coarsenUntil, fileGraphScene, groupedFileGraphScene, architectureScene, groupedArchitectureScene } from '../src/render/diagrams.js';
import { sceneToExcalidraw, validateExcalidraw } from '../src/render/excalidraw.js';
import { renderReport } from '../src/render/report.js';

/**
 * Synthetic extraction: `dirs` directories with `per` files each; every file in
 * directory i imports every file in directory i+1 (so edges = (dirs-1) * per^2).
 */
function denseExtraction({ dirs = 4, per = 4, root = 'src' } = {}) {
  const files = []; const nodes = []; const edges = [];
  const name = (d, f) => `${root}/d${d}/f${f}.ts`;
  for (let d = 0; d < dirs; d++) for (let f = 0; f < per; f++) {
    const p = name(d, f);
    nodes.push({ id: p, changed: d === 0, kind: 'file', module: root });
    if (d === 0) files.push({ path: p, status: f === 0 ? 'added' : 'modified', additions: 3, deletions: 1, module: root, systems: [], role: 'code', language: 'TypeScript' });
  }
  for (let d = 0; d < dirs - 1; d++) for (let a = 0; a < per; a++) for (let b = 0; b < per; b++) edges.push({ from: name(d, a), to: name(d + 1, b) });
  edges.sort((x, y) => (x.from + x.to).localeCompare(y.from + y.to));
  return {
    schemaVersion: '1', tool: { version: 'test' }, repo: { name: 'dense' }, range: {}, commits: [], stats: { files: files.length, additions: 12, deletions: 4, byStatus: {} },
    files, modules: [{ name: root, files: files.length, additions: 12, deletions: 4, statuses: { modified: 3, added: 1 }, languages: {}, systems: [] }],
    systems: {}, importGraph: { nodes, edges, modules: [{ name: root, changed: true }], moduleEdges: [], scanned: nodes.length, truncated: false }, diffs: {},
  };
}

test('aggregateEdges sums counts per group pair, drops self-loops, sorts', () => {
  const e = [{ from: 'a/1', to: 'b/1' }, { from: 'a/2', to: 'b/1' }, { from: 'a/1', to: 'a/2' }, { from: 'b/1', to: 'a/1', count: 3 }];
  assert.deepEqual(aggregateEdges(e, parentKey), [{ from: 'a', to: 'b', count: 2 }, { from: 'b', to: 'a', count: 3 }]);
  assert.equal(parentKey('apps/web/src'), 'apps/web');
  assert.equal(parentKey('top'), 'top');
});

test('coarsenUntil climbs directory levels only while still dense and never to a single node', () => {
  const edges = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) if (i !== j) edges.push({ from: `x/m${i}/f`, to: `y/m${j}/f` }); // 30 edges at m-level
  const tight = coarsenUntil(edges, (id) => id.slice(0, id.lastIndexOf('/')), 10);
  assert.equal(tight.level, 1);
  assert.deepEqual(tight.edges, [{ from: 'x', to: 'y', count: 30 }]);
  const loose = coarsenUntil(edges, (id) => id.slice(0, id.lastIndexOf('/')), 40);
  assert.equal(loose.level, 0);
  assert.equal(loose.edges.length, 30);
  // collapsing a/x and a/y into "a" would leave no edges: stay at the finer level
  const one = coarsenUntil([{ from: 'a/x/1', to: 'a/y/1' }, { from: 'a/y/1', to: 'a/x/1' }], (id) => id.slice(0, id.lastIndexOf('/')), 1);
  assert.equal(one.level, 0);
});

test(`threshold: ${DENSE_EDGES} drawn edges stay full, ${DENSE_EDGES + 1} switch to grouped`, () => {
  assert.equal(DENSE_EDGES, 40);
  const at = { arrows: new Array(DENSE_EDGES).fill({}) };
  const over = { arrows: new Array(DENSE_EDGES + 1).fill({}) };
  assert.equal(isDense(at), false);
  assert.equal(isDense(over), true);
  assert.equal(isDense(null), false);
  const sparse = denseExtraction({ dirs: 3, per: 3 }); // 18 edges
  assert.equal(isDense(fileGraphScene(sparse)), false);
  const dense = denseExtraction({ dirs: 4, per: 4 }); // 48 edges
  assert.equal(isDense(fileGraphScene(dense)), true);
});

test('grouped file graph: one node per directory, edges carry import counts', () => {
  const ex = denseExtraction({ dirs: 4, per: 4 });
  const g = groupedFileGraphScene(ex);
  assert.deepEqual(g.shapes.map((s) => s.key), ['src/d0', 'src/d1', 'src/d2', 'src/d3']);
  assert.deepEqual(g.arrows.map((a) => a.label), ['16 imports', '16 imports', '16 imports']);
  const tone = Object.fromEntries(g.shapes.map((s) => [s.key, s.tone]));
  assert.deepEqual(tone, { 'src/d0': 'changed', 'src/d1': 'context', 'src/d2': 'context', 'src/d3': 'context' });
  assert.ok(g.shapes[0].lines[1].includes('4 files') && g.shapes[0].lines[1].includes('4'));
  assert.deepEqual(validateExcalidraw(sceneToExcalidraw(g)), []);
});

test('grouped scenes are deterministic', () => {
  const a = JSON.stringify(sceneToExcalidraw(groupedFileGraphScene(denseExtraction())));
  const b = JSON.stringify(sceneToExcalidraw(groupedFileGraphScene(denseExtraction())));
  assert.equal(a, b);
  // input edge order does not matter
  const shuffled = denseExtraction();
  shuffled.importGraph.edges.reverse();
  assert.equal(JSON.stringify(groupedFileGraphScene(shuffled).arrows.map((x) => [x.from, x.to, x.label])), JSON.stringify(groupedFileGraphScene(denseExtraction()).arrows.map((x) => [x.from, x.to, x.label])));
});

test('dense architecture merges modules into parent directories', () => {
  const mods = []; const moduleEdges = [];
  for (let i = 0; i < 8; i++) mods.push({ name: `apps/a${i}`, files: 1, additions: 1, deletions: 0, statuses: { modified: 1 }, systems: [] });
  for (let i = 0; i < 8; i++) mods.push({ name: `libs/l${i}`, files: 1, additions: 1, deletions: 0, statuses: { modified: 1 }, systems: [] });
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) moduleEdges.push({ from: `apps/a${i}`, to: `libs/l${j}`, count: 1 }); // 64
  const ex = { files: mods.map((m, i) => ({ path: `${m.name}/x${i}.ts`, status: 'modified', additions: 1, deletions: 0, role: 'code', systems: [] })), modules: mods, importGraph: { modules: mods.map((m) => ({ name: m.name })), moduleEdges, nodes: [], edges: [] } };
  const full = architectureScene(ex);
  assert.ok(isDense(full));
  const g = groupedArchitectureScene(ex);
  assert.equal(g.id, 'architecture-grouped');
  assert.deepEqual(g.shapes.map((s) => s.key), ['apps', 'libs']);
  assert.deepEqual(g.arrows.map((a) => a.label), ['64 imports']);
  assert.ok(g.shapes[0].lines[1].startsWith('8 files'));
  assert.deepEqual(validateExcalidraw(sceneToExcalidraw(g)), []);
});

test('report: grouped view by default, full graph collapsed, both exported', () => {
  const ex = denseExtraction({ dirs: 4, per: 4 });
  const { html, diagrams } = renderReport({ extraction: ex, lang: 'en' });
  assert.deepEqual(diagrams.map((d) => d.id).filter((id) => id.startsWith('file-graph')), ['file-graph-grouped', 'file-graph']);
  const grouped = html.indexOf('data-diagram="file-graph-grouped"');
  const details = html.indexOf('<details class="full-graph">');
  const full = html.indexOf('data-diagram="file-graph"');
  assert.ok(grouped > 0 && grouped < details && details < full, 'grouped first, full inside a closed <details>');
  assert.match(html, /Show the full graph \(48 edges\)/);
  const sparse = renderReport({ extraction: denseExtraction({ dirs: 3, per: 3 }), lang: 'en' });
  assert.ok(!sparse.diagrams.some((d) => d.id === 'file-graph-grouped'));
  assert.ok(!sparse.html.includes('<details class="full-graph">'));
});
