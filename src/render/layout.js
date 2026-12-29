// Deterministic layered layout (Sugiyama-lite) — no layout library.
//  1. break cycles with a DFS in sorted order (back edges are reversed)
//  2. assign layers by longest path from sources
//  3. order nodes inside each layer with barycenter sweeps (ties broken by id)
//  4. place layers left-to-right (LR) or top-to-bottom (TB); isolated nodes go
//     to a grid below/after the graph so edge-less diagrams stay compact.

/**
 * @typedef {{ id: string, w: number, h: number }} LNode
 * @typedef {{ from: string, to: string }} LEdge
 * @param {LNode[]} nodes @param {LEdge[]} edges
 * @param {{ direction?: 'LR'|'TB', gapLayer?: number, gapNode?: number, margin?: number, gridCols?: number }} [opts]
 * @returns {{ pos: Map<string,{x:number,y:number,w:number,h:number,layer:number}>, width: number, height: number, routes: Map<number, number[][]> }}
 */
export function layered(nodes, edges, opts = {}) {
  const dir = opts.direction || 'LR';
  const gapLayer = opts.gapLayer ?? (dir === 'LR' ? 90 : 70);
  const gapNode = opts.gapNode ?? (dir === 'LR' ? 28 : 40);
  const margin = opts.margin ?? 24;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const valid = edges.filter((e) => byId.has(e.from) && byId.has(e.to) && e.from !== e.to);
  const ids = [...byId.keys()].sort();

  // 1. cycle breaking
  const out = new Map(ids.map((id) => [id, []]));
  valid.forEach((e, i) => out.get(e.from).push(i));
  for (const list of out.values()) list.sort((a, b) => valid[a].to.localeCompare(valid[b].to));
  const reversed = new Set();
  const state = new Map();
  const dfs = (u) => {
    state.set(u, 1);
    for (const i of out.get(u)) {
      const v = valid[i].to;
      if (state.get(v) === 1) reversed.add(i);
      else if (!state.has(v)) dfs(v);
    }
    state.set(u, 2);
  };
  for (const id of ids) if (!state.has(id)) dfs(id);
  const dag = valid.map((e, i) => (reversed.has(i) ? { from: e.to, to: e.from } : e));

  // 2. layering (longest path)
  const preds = new Map(ids.map((id) => [id, []]));
  const succs = new Map(ids.map((id) => [id, []]));
  for (const e of dag) { preds.get(e.to).push(e.from); succs.get(e.from).push(e.to); }
  const layer = new Map();
  const visit = (u) => {
    if (layer.has(u)) return layer.get(u);
    layer.set(u, 0);
    let l = 0;
    for (const p of preds.get(u)) l = Math.max(l, visit(p) + 1);
    layer.set(u, l);
    return l;
  };
  ids.forEach(visit);

  const connected = ids.filter((id) => preds.get(id).length || succs.get(id).length);
  const isolated = ids.filter((id) => !preds.get(id).length && !succs.get(id).length);

  // 3. ordering
  const maxL = connected.reduce((m, id) => Math.max(m, layer.get(id)), 0);
  const layers = Array.from({ length: maxL + 1 }, () => []);
  for (const id of connected) layers[layer.get(id)].push(id);
  const order = new Map();
  layers.forEach((L) => L.forEach((id, i) => order.set(id, i)));
  const bary = (id, nb) => {
    const list = nb.get(id);
    if (!list.length) return order.get(id);
    return list.reduce((s, x) => s + order.get(x), 0) / list.length;
  };
  for (let iter = 0; iter < 6; iter++) {
    const down = iter % 2 === 0;
    const seq = down ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const L of seq) {
      const scored = L.map((id) => [id, bary(id, down ? preds : succs)]);
      scored.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
      L.length = 0;
      scored.forEach(([id], i) => { L.push(id); order.set(id, i); });
    }
  }

  // 4. coordinates
  const pos = new Map();
  const along = (n) => (dir === 'LR' ? n.w : n.h); // size along the layer axis
  const across = (n) => (dir === 'LR' ? n.h : n.w);
  const layerThickness = layers.map((L) => Math.max(0, ...L.map((id) => along(byId.get(id)))));
  const layerSpan = layers.map((L) => L.reduce((s, id) => s + across(byId.get(id)), 0) + Math.max(0, L.length - 1) * gapNode);
  const maxSpan = Math.max(0, ...layerSpan);
  let cursor = margin;
  layers.forEach((L, li) => {
    let c = margin + (maxSpan - layerSpan[li]) / 2;
    for (const id of L) {
      const n = byId.get(id);
      const offAlong = (layerThickness[li] - along(n)) / 2;
      const p = dir === 'LR'
        ? { x: cursor + offAlong, y: c, w: n.w, h: n.h, layer: li }
        : { x: c, y: cursor + offAlong, w: n.w, h: n.h, layer: li };
      pos.set(id, p);
      c += across(n) + gapNode;
    }
    cursor += layerThickness[li] + gapLayer;
  });
  let graphW = 0;
  let graphH = 0;
  for (const p of pos.values()) { graphW = Math.max(graphW, p.x + p.w); graphH = Math.max(graphH, p.y + p.h); }

  // isolated nodes in a grid after the graph
  if (isolated.length) {
    const cols = opts.gridCols ?? Math.max(1, Math.min(4, Math.ceil(Math.sqrt(isolated.length))));
    const cellW = Math.max(...isolated.map((id) => byId.get(id).w)) + gapNode;
    const cellH = Math.max(...isolated.map((id) => byId.get(id).h)) + gapNode;
    const startY = connected.length ? graphH + gapLayer * 0.6 : margin;
    isolated.forEach((id, i) => {
      const n = byId.get(id);
      const p = { x: margin + (i % cols) * cellW, y: startY + Math.floor(i / cols) * cellH, w: n.w, h: n.h, layer: -1 };
      pos.set(id, p);
      graphW = Math.max(graphW, p.x + p.w);
      graphH = Math.max(graphH, p.y + p.h);
    });
  }

  // edge routes (index matches the input `edges` array)
  const routes = new Map();
  edges.forEach((e, i) => {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    if (!a || !b || e.from === e.to) return;
    routes.set(i, route(a, b, dir, gapLayer, margin));
  });
  return { pos, width: Math.ceil(graphW + margin), height: Math.ceil(graphH + margin), routes };
}

function route(a, b, dir, gapLayer, margin) {
  if (dir === 'LR') {
    const forward = b.x >= a.x + a.w;
    const s = [a.x + a.w, a.y + a.h / 2];
    const t = [b.x, b.y + b.h / 2];
    if (forward) {
      if (Math.abs(s[1] - t[1]) < 1) return [s, t];
      const mx = Math.round(s[0] + Math.min(gapLayer / 2, (t[0] - s[0]) / 2));
      return [s, [mx, s[1]], [mx, t[1]], t];
    }
    // backward / same-layer: loop above both nodes
    const top = Math.max(4, Math.min(a.y, b.y) - 18);
    const s2 = [a.x + a.w / 2, a.y];
    const t2 = [b.x + b.w / 2, b.y];
    return [s2, [s2[0], top], [t2[0], top], t2];
  }
  const forward = b.y >= a.y + a.h;
  const s = [a.x + a.w / 2, a.y + a.h];
  const t = [b.x + b.w / 2, b.y];
  if (forward) {
    if (Math.abs(s[0] - t[0]) < 1) return [s, t];
    const my = Math.round(s[1] + Math.min(gapLayer / 2, (t[1] - s[1]) / 2));
    return [s, [s[0], my], [t[0], my], t];
  }
  const side = Math.max(a.x + a.w, b.x + b.w) + 22;
  const s2 = [a.x + a.w, a.y + a.h / 2];
  const t2 = [b.x + b.w, b.y + b.h / 2];
  return [s2, [side, s2[1]], [side, t2[1]], t2];
}

/** Approximate rendered text width (px) for a sans-serif font. */
export function textWidth(text, size = 13) {
  let w = 0;
  for (const ch of String(text)) w += /[ilj.,:;'|!]/.test(ch) ? 0.3 : /[MW@%]/.test(ch) ? 0.9 : /[A-Z0-9]/.test(ch) ? 0.66 : 0.56;
  return Math.ceil(w * size);
}

export function truncate(text, max) {
  const s = String(text);
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}
