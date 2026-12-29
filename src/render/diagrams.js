// Build renderer-neutral "scenes" from extraction / narrative data. Both the SVG
// renderer (report.html) and the Excalidraw exporter consume the same scene, so
// the two outputs always show the same diagram.
import { layered, textWidth, truncate } from './layout.js';
import { localize } from './i18n.js';

// Diagram chrome defaults to English when no localized table is passed.
const EN = localize('en');

/**
 * @typedef {{ id: string, shape: 'rect'|'ellipse'|'diamond'|'io', x: number, y: number, w: number, h: number, lines: string[], tone: string, title?: string }} Shape
 * @typedef {{ id: string, from?: string|null, to?: string|null, points: number[][], label?: string|null, dashed?: boolean, tone?: string }} Arrow
 * @typedef {{ id: string, points: number[][], dashed?: boolean }} Line
 * @typedef {{ id: string, x: number, y: number, text: string, size: number, anchor: 'start'|'middle', tone?: string }} Text
 * @typedef {{ id: string, title: string, kind: string, source: 'extracted'|'inferred', width: number, height: number, shapes: Shape[], arrows: Arrow[], lines: Line[], texts: Text[], note?: string }} Scene
 */

const slug = (s) => String(s).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'x';

function boxSize(lines, { min = 110, max = 260, pad = 28, line = 18, size = 13 } = {}) {
  const w = Math.min(max, Math.max(min, ...lines.map((l, i) => textWidth(l, i === 0 ? size : size - 2) + pad)));
  return { w: Math.round(w), h: Math.round(pad * 0.8 + lines.length * line) };
}

function toneForStatuses(statuses) {
  const keys = Object.keys(statuses || {});
  if (keys.length === 1 && keys[0] === 'added') return 'added';
  if (keys.length === 1 && keys[0] === 'deleted') return 'deleted';
  return 'changed';
}

function fmtDelta(a, d) { return `+${a} −${d}`; }

/**
 * When the whole change lives inside one or two modules (typical of a feature
 * inside src/), a module-level diagram is a single box. Zoom in: group by the
 * first two directories below the common prefix of the changed files instead.
 */
export function focusedGrouping(ex) {
  const changed = (ex.files || []).filter((f) => f.status !== 'deleted' && f.role !== 'docs');
  if ((ex.modules || []).length > 2 || changed.length < 3) return null;
  const dirs = changed.map((f) => f.path.split('/').slice(0, -1));
  let prefix = dirs[0] || [];
  for (const d of dirs) { let i = 0; while (i < prefix.length && i < d.length && prefix[i] === d[i]) i++; prefix = prefix.slice(0, i); }
  const keyOf = (path) => {
    const parts = path.replace(/\/$/, '').split('/');
    const dir = parts.slice(0, -1);
    const inside = prefix.every((p, i) => dir[i] === p);
    if (inside) { const rest = dir.slice(prefix.length, prefix.length + 2); return rest.length ? rest.join('/') : '(' + (prefix[prefix.length - 1] || 'root') + ')'; }
    return dir.slice(0, 3).join('/') || '(root)';
  };
  const stats = new Map();
  for (const f of ex.files || []) {
    const k = keyOf(f.path);
    const m = stats.get(k) || { name: k, files: 0, additions: 0, deletions: 0, statuses: {}, systems: [] };
    m.files++; m.additions += f.additions; m.deletions += f.deletions; m.statuses[f.status] = (m.statuses[f.status] || 0) + 1;
    for (const sy of f.systems) if (!m.systems.includes(sy)) m.systems.push(sy);
    stats.set(k, m);
  }
  const ig = ex.importGraph || { edges: [] };
  const edges = new Map();
  const all = new Set(stats.keys());
  for (const e of ig.edges) {
    const a = keyOf(e.from); const b = keyOf(e.to);
    all.add(a); all.add(b);
    if (a === b) continue;
    const k = a + '\0' + b;
    edges.set(k, { from: a, to: b, count: (edges.get(k)?.count || 0) + 1 });
  }
  return { keyOf, prefix: prefix.join('/'), modules: [...stats.values()], moduleEdges: [...edges.values()], all: [...all] };
}

/** Module-level architecture diagram from the import graph. */
export function architectureScene(ex, { maxNodes = 24, T = EN } = {}) {
  const focus = focusedGrouping(ex);
  if (focus) {
    ex = { ...ex, modules: focus.modules, importGraph: { modules: focus.all.map((name) => ({ name })), moduleEdges: focus.moduleEdges } };
  }
  const scene = architectureSceneInner(ex, { maxNodes, T });
  if (focus) { scene.title = T.fmt('diagArchitectureZoomed', { prefix: focus.prefix || 'repo' }); }
  return scene;
}

function architectureSceneInner(ex, { maxNodes, T }) {
  const ig = ex.importGraph || { modules: [], moduleEdges: [] };
  const modStats = new Map((ex.modules || []).map((m) => [m.name, m]));
  const degree = new Map();
  for (const e of ig.moduleEdges) { degree.set(e.from, (degree.get(e.from) || 0) + e.count); degree.set(e.to, (degree.get(e.to) || 0) + e.count); }
  const all = new Set([...(ex.modules || []).map((m) => m.name), ...ig.modules.map((m) => m.name)]);
  const ranked = [...all].sort((a, b) => {
    const ca = modStats.has(a) ? 1 : 0; const cb = modStats.has(b) ? 1 : 0;
    if (ca !== cb) return cb - ca;
    const sa = (modStats.get(a)?.additions || 0) + (modStats.get(a)?.deletions || 0) + (degree.get(a) || 0) * 5;
    const sb = (modStats.get(b)?.additions || 0) + (modStats.get(b)?.deletions || 0) + (degree.get(b) || 0) * 5;
    return sb - sa || a.localeCompare(b);
  });
  const keep = new Set(ranked.slice(0, maxNodes));
  const hidden = all.size - keep.size;
  const nodes = [...keep].sort().map((name) => {
    const m = modStats.get(name);
    const lines = [truncate(name, 30), m ? `${T.plural('nFiles', m.files)} · ${fmtDelta(m.additions, m.deletions)}` : T.diagContext];
    if (m?.systems?.length) lines.push(m.systems.join(' · '));
    return { id: name, lines, tone: m ? toneForStatuses(m.statuses) : 'context', ...boxSize(lines, { min: 130 }) };
  });
  const edges = ig.moduleEdges.filter((e) => keep.has(e.from) && keep.has(e.to));
  return graphScene({
    id: 'architecture', title: T.diagArchitecture, kind: 'architecture', source: 'extracted', nodes, edges,
    edgeLabel: (e) => (e.count > 1 ? T.plural('nImports', e.count) : null), direction: 'LR',
    note: hidden > 0 ? T.plural('modulesHidden', hidden) : null,
  });
}

/** File-level dependency graph: changed files + direct neighbours. */
export function fileGraphScene(ex, { maxNodes = 36, T = EN } = {}) {
  const ig = ex.importGraph || { nodes: [], edges: [] };
  if (!ig.nodes.length) return null;
  const fileStatus = new Map((ex.files || []).map((f) => [f.path, f]));
  const degree = new Map();
  for (const e of ig.edges) { degree.set(e.from, (degree.get(e.from) || 0) + 1); degree.set(e.to, (degree.get(e.to) || 0) + 1); }
  const ranked = [...ig.nodes].sort((a, b) => (Number(b.changed) - Number(a.changed)) || ((degree.get(b.id) || 0) - (degree.get(a.id) || 0)) || a.id.localeCompare(b.id));
  const keep = new Set(ranked.slice(0, maxNodes).map((n) => n.id));
  const nodes = ig.nodes.filter((n) => keep.has(n.id)).map((n) => {
    const parts = n.id.replace(/\/$/, '').split('/');
    const name = n.kind === 'go-package' ? `${parts[parts.length - 1] || '(root)'}/` : parts[parts.length - 1];
    const dir = parts.slice(0, -1).join('/') || '.';
    const f = fileStatus.get(n.id);
    const lines = [truncate(name, 32), truncate(dir, 36)];
    if (f) lines.push(`${T[f.status] || f.status} · ${fmtDelta(f.additions, f.deletions)}`);
    const tone = !n.changed ? 'context' : f?.status === 'added' ? 'added' : 'changed';
    return { id: n.id, lines, tone, title: n.id, ...boxSize(lines, { min: 120, max: 240 }) };
  });
  const edges = ig.edges.filter((e) => keep.has(e.from) && keep.has(e.to));
  return graphScene({
    id: 'file-graph', title: T.diagFileGraph, kind: 'dependency-graph', source: 'extracted', nodes, edges, direction: 'LR',
    note: ig.nodes.length > nodes.length ? T.plural('nodesHidden', ig.nodes.length - nodes.length) : (ig.truncated ? T.largeRepo : null),
  });
}

function graphScene({ id, title, kind, source, nodes, edges, edgeLabel, direction, note, shapeOf }) {
  const L = layered(nodes, edges, { direction });
  const shapes = nodes.map((n) => {
    const p = L.pos.get(n.id);
    return { id: `${id}:n:${slug(n.id)}`, key: n.id, shape: shapeOf ? shapeOf(n) : 'rect', x: p.x, y: p.y, w: p.w, h: p.h, lines: n.lines, tone: n.tone, title: n.title || n.id };
  });
  const idOf = new Map(shapes.map((s) => [s.key, s.id]));
  const arrows = [];
  edges.forEach((e, i) => {
    const pts = L.routes.get(i);
    if (!pts) return;
    arrows.push({ id: `${id}:e:${i}`, from: idOf.get(e.from), to: idOf.get(e.to), points: pts, label: edgeLabel ? edgeLabel(e) : (e.label || null), dashed: !!e.dashed, tone: e.tone || 'edge' });
  });
  return { id, title, kind, source, width: L.width, height: L.height, shapes, arrows, lines: [], texts: [], note: note || null };
}

/** Sequence diagram from a narrative flow. */
export function sequenceScene(flow) {
  const id = `flow-${slug(flow.id)}`;
  const margin = 24;
  const headH = 44;
  const stepH = 46;
  // Actors are ellipses, whose usable width is ~75% of the box: give them extra room.
  const cols = flow.participants.map((p) => ({ p, w: Math.max(110, Math.min(p.kind === 'actor' ? 260 : 220, textWidth(truncate(p.label, 28), 13) + (p.kind === 'actor' ? 56 : 30))) }));
  // column spacing must fit the longest message between adjacent columns
  const idx = new Map(flow.participants.map((p, i) => [p.id, i]));
  const gaps = new Array(Math.max(0, cols.length - 1)).fill(150);
  const i0 = (s) => flow.steps.indexOf(s) + 1;
  for (const s of flow.steps) {
    const a = idx.get(s.from); const b = idx.get(s.to);
    if (a === undefined || b === undefined || a === b) continue;
    const lo = Math.min(a, b); const hi = Math.max(a, b);
    const need = textWidth(`${i0(s)}. ${s.message}`, 14) + 48;
    const span = hi - lo;
    for (let k = lo; k < hi; k++) gaps[k] = Math.max(gaps[k], Math.min(420, need / span));
  }
  // centers spaced so each gap fits both half-widths and the longest message
  const xs = [];
  let cx = margin + cols[0].w / 2;
  cols.forEach((c, i) => { xs.push(cx); if (i < cols.length - 1) cx += Math.max(gaps[i], c.w / 2 + cols[i + 1].w / 2 + 30); });
  const top = margin;
  const bodyTop = top + headH + 24;
  const bottom = bodyTop + flow.steps.length * stepH + 10;
  const shapes = cols.map((c, i) => ({
    id: `${id}:p:${slug(c.p.id)}`, key: c.p.id, shape: c.p.kind === 'actor' ? 'ellipse' : 'rect', x: Math.round(xs[i] - c.w / 2), y: top, w: Math.round(c.w), h: headH,
    lines: [truncate(c.p.label, 28), ...(c.p.kind && c.p.kind !== 'service' ? [`«${c.p.kind}»`] : [])], tone: c.p.kind === 'database' ? 'db' : c.p.kind === 'external' ? 'context' : 'neutral', title: c.p.label,
  }));
  const lines = cols.map((c, i) => ({ id: `${id}:l:${slug(c.p.id)}`, points: [[xs[i], top + headH], [xs[i], bottom]], dashed: true }));
  const arrows = [];
  flow.steps.forEach((s, i) => {
    const a = idx.get(s.from); const b = idx.get(s.to);
    const y = bodyTop + i * stepH + 18;
    const label = `${i + 1}. ${truncate(s.message, 60)}`;
    const tone = s.changed ? 'changed' : 'edge';
    if (a === b) {
      const x0 = xs[a];
      arrows.push({ id: `${id}:s:${i}`, from: null, to: null, points: [[x0, y - 6], [x0 + 46, y - 6], [x0 + 46, y + 14], [x0 + 4, y + 14]], label, labelAt: [x0 + 52, y - 12], labelAnchor: 'start', dashed: s.kind === 'return' || s.kind === 'async', tone });
    } else {
      const dirSign = xs[b] > xs[a] ? 1 : -1;
      arrows.push({ id: `${id}:s:${i}`, from: null, to: null, points: [[xs[a] + dirSign * 2, y], [xs[b] - dirSign * 4, y]], label, labelAt: [(xs[a] + xs[b]) / 2, y - 7], labelAnchor: 'middle', dashed: s.kind === 'return' || s.kind === 'async', tone });
    }
  });
  const width = Math.ceil(xs[xs.length - 1] + cols[cols.length - 1].w / 2 + margin + 60);
  return { id, title: flow.title, kind: 'sequence', source: 'inferred', width, height: Math.ceil(bottom + margin), shapes, arrows, lines, texts: [], note: null };
}

/** Flowchart from a narrative flowchart (top-to-bottom layered layout). */
export function flowchartScene(fc) {
  const id = `flowchart-${slug(fc.id)}`;
  const nodes = fc.nodes.map((n) => {
    const lines = [truncate(n.label, 34)];
    const size = boxSize(lines, { min: 110, max: 240 });
    if (n.kind === 'decision') { size.w = Math.max(140, size.w + 50); size.h = Math.max(70, size.h + 30); }
    return { id: n.id, lines, tone: n.changed ? 'changed' : n.kind === 'start' || n.kind === 'end' ? 'terminal' : 'neutral', kind: n.kind || 'process', title: n.label, ...size };
  });
  const kinds = new Map(nodes.map((n) => [n.id, n.kind]));
  return graphScene({
    id, title: fc.title, kind: 'flowchart', source: 'inferred', nodes, edges: fc.edges, direction: 'TB',
    shapeOf: (n) => ({ start: 'ellipse', end: 'ellipse', decision: 'diamond', io: 'io' }[kinds.get(n.id)] || 'rect'),
  });
}

/** Factory timeline as a left-to-right chain of stages. */
export function timelineScene(ctx, T = EN) {
  if (!ctx) return null;
  const stages = [];
  if (ctx.intake) stages.push({ id: 'intake', lines: [T.intake], tone: 'neutral' });
  if (ctx.spec) stages.push({ id: 'spec', lines: [T.spec], tone: 'neutral' });
  for (const r of ctx.rounds) {
    const verdicts = r.reviews.map((v) => `${v.name}: ${v.verdict}`);
    stages.push({ id: `round-${r.n}`, lines: [T.fmt('roundN', { n: r.n }), `${T.gate}: ${T.result[r.gateResult] || r.gateResult}`, ...verdicts.slice(0, 3)], tone: r.gateResult === 'pass' ? 'added' : r.gateResult === 'fail' ? 'deleted' : 'context' });
  }
  if (ctx.decision) stages.push({ id: 'decision', lines: [T.decision], tone: 'terminal' });
  if (!stages.length) return null;
  const nodes = stages.map((s) => ({ ...s, ...boxSize(s.lines, { min: 100, max: 220 }) }));
  const edges = nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id }));
  return graphScene({ id: 'timeline', title: T.timeline, kind: 'timeline', source: 'extracted', nodes, edges, direction: 'LR' });
}
