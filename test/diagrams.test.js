import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { layered } from '../src/render/layout.js';
import { architectureScene, fileGraphScene, sequenceScene, flowchartScene, timelineScene } from '../src/render/diagrams.js';
import { sceneToExcalidraw, validateExcalidraw } from '../src/render/excalidraw.js';
import { sceneToSvg } from '../src/render/svg.js';
import { readContext } from '../src/context.js';
import { extract } from '../src/extract/index.js';
import { buildFixtureRepo } from './fixture-repo.js';

const narrative = JSON.parse(readFileSync(new URL('../examples/narrative.example.json', import.meta.url), 'utf8'));
let fx; let ex;
before(async () => { fx = buildFixtureRepo(); ex = await extract({ repo: fx.repo.dir, base: fx.base, head: fx.head, provider: 'none' }); });
after(() => fx.repo.cleanup());

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('layered layout: deterministic, no overlaps, edges flow left to right', () => {
  const nodes = ['a', 'b', 'c', 'd', 'e', 'lonely'].map((id) => ({ id, w: 100, h: 40 }));
  const edges = [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'a', to: 'd' }, { from: 'd', to: 'c' }, { from: 'c', to: 'a' }, { from: 'e', to: 'c' }];
  const L1 = layered(nodes, edges);
  const L2 = layered([...nodes].reverse(), [...edges].reverse());
  for (const n of nodes) assert.deepEqual({ ...L1.pos.get(n.id), layer: 0 }, { ...L2.pos.get(n.id), layer: 0 }, `deterministic ${n.id}`);
  const ps = [...L1.pos.values()];
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) assert.ok(!overlap(ps[i], ps[j]), `overlap ${i} ${j}`);
  assert.ok(L1.pos.get('b').x > L1.pos.get('a').x);
  assert.ok(L1.pos.get('c').x > L1.pos.get('b').x);
  assert.equal(L1.pos.get('lonely').layer, -1, 'isolated node goes to the grid');
  assert.equal(L1.routes.size, edges.length, 'every edge (incl. the cycle) is routed');
});

test('top-to-bottom layout for flowcharts', () => {
  const L = layered([{ id: 'a', w: 80, h: 30 }, { id: 'b', w: 80, h: 30 }], [{ from: 'a', to: 'b' }], { direction: 'TB' });
  assert.ok(L.pos.get('b').y > L.pos.get('a').y + 30);
});

function allScenes() {
  return [
    architectureScene(ex), fileGraphScene(ex),
    ...narrative.flows.map(sequenceScene), ...narrative.flowcharts.map(flowchartScene),
    timelineScene(readContext(fileURLToPath(new URL('../examples/factory-job', import.meta.url)))),
  ];
}

test('architecture scene highlights changed modules and shows context', () => {
  const s = architectureScene(ex);
  const tone = Object.fromEntries(s.shapes.map((x) => [x.key, x.tone]));
  assert.equal(tone.server, 'changed');
  assert.ok(s.arrows.length >= 0);
  const fg = fileGraphScene(ex);
  assert.ok(fg.shapes.some((x) => x.key === 'src/util.js' && x.tone === 'context'));
  assert.ok(fg.shapes.some((x) => x.key === 'src/feature.ts' && x.tone === 'added'));
});

test('every scene exports valid Excalidraw (unique ids, bindings resolve both ways)', () => {
  for (const scene of allScenes()) {
    const doc = sceneToExcalidraw(scene);
    assert.deepEqual(validateExcalidraw(doc), [], scene.id);
    const ids = doc.elements.map((e) => e.id);
    assert.equal(new Set(ids).size, ids.length, `${scene.id} unique ids`);
    assert.deepEqual(Object.keys(doc).sort(), ['appState', 'elements', 'files', 'source', 'type', 'version']);
    for (const e of doc.elements.filter((x) => x.type === 'arrow' && x.startBinding)) {
      const t = doc.elements.find((x) => x.id === e.startBinding.elementId);
      assert.ok(['rectangle', 'ellipse', 'diamond'].includes(t.type));
    }
  }
});

test('graph arrows are bound to shapes on both ends', () => {
  const doc = sceneToExcalidraw(flowchartScene(narrative.flowcharts[0]));
  const arrows = doc.elements.filter((e) => e.type === 'arrow');
  assert.equal(arrows.length, 4);
  for (const a of arrows) { assert.ok(a.startBinding && a.endBinding, a.id); }
  const labelled = arrows.filter((a) => a.boundElements?.some((b) => b.type === 'text'));
  assert.equal(labelled.length, 2, 'yes/no labels are bound text');
  const diamond = doc.elements.find((e) => e.type === 'diamond');
  assert.ok(diamond, 'decision renders as diamond');
});

test('excalidraw output is deterministic', () => {
  const a = JSON.stringify(sceneToExcalidraw(sequenceScene(narrative.flows[0])));
  const b = JSON.stringify(sceneToExcalidraw(sequenceScene(narrative.flows[0])));
  assert.equal(a, b);
});

test('validator catches broken documents', () => {
  const doc = sceneToExcalidraw(flowchartScene(narrative.flowcharts[0]));
  const arrow = doc.elements.find((e) => e.type === 'arrow');
  arrow.endBinding.elementId = 'ghost';
  doc.elements.push({ ...doc.elements[1] });
  const errs = validateExcalidraw(doc);
  assert.ok(errs.some((e) => e.includes('missing ghost')));
  assert.ok(errs.some((e) => e.startsWith('duplicate id')));
});

test('sequence scene: one arrow per step, return steps dashed, changed steps highlighted', () => {
  const s = sequenceScene(narrative.flows[0]);
  assert.equal(s.arrows.length, narrative.flows[0].steps.length);
  assert.equal(s.lines.length, narrative.flows[0].participants.length);
  assert.equal(s.arrows[3].dashed, true);
  assert.equal(s.arrows[0].tone, 'changed');
  assert.equal(s.source, 'inferred');
});

test('SVG output escapes labels', () => {
  const svg = sceneToSvg(sequenceScene({ id: 'x', title: '<b>t</b>', participants: [{ id: 'a', label: '<img src=x onerror=alert(1)>' }, { id: 'b', label: 'B' }], steps: [{ from: 'a', to: 'b', message: '"><script>alert(1)</script>' }] }));
  assert.ok(!svg.includes('<script>'));
  assert.ok(!svg.includes('<img'));
  assert.ok(svg.includes('&lt;script&gt;'));
});

test('sequence: a self-message label fits inside the diagram and before the next lifeline', async () => {
  const { textWidth } = await import('../src/render/layout.js');
  const msg = 'checks the length <= max and returns the text unchanged';
  const flow = (who) => ({
    id: 'self', title: 'Self', participants: [{ id: 'a', label: 'Caller' }, { id: 'b', label: 'truncate()' }],
    steps: [{ from: 'a', to: 'b', message: 'call' }, { from: who, to: who, message: msg }],
  });
  // On the last column: the scene must be wide enough for the whole label.
  let scene = sequenceScene(flow('b'));
  let label = scene.arrows.find((a) => a.labelAnchor === 'start');
  assert.ok(label.labelAt[0] + textWidth(label.label, 14) <= scene.width, 'label ends inside the scene');
  // On a middle column: the next lifeline sits to the right of the label.
  scene = sequenceScene(flow('a'));
  label = scene.arrows.find((a) => a.labelAnchor === 'start');
  const nextLifeline = scene.lines[1].points[0][0];
  assert.ok(label.labelAt[0] + textWidth(label.label, 14) < nextLifeline, 'label ends before the next lifeline');
});
