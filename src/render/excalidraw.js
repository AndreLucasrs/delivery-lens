// Scene -> Excalidraw scene JSON (type "excalidraw", version 2).
// Shapes become rectangle/ellipse/diamond with a bound text label; edges become
// arrows whose start/endBinding point at the shapes, and each shape lists the
// arrow in its boundElements (both sides of the binding, as Excalidraw expects).

import { isWide } from './layout.js';

const PALETTE = {
  changed: { stroke: '#e8590c', bg: '#ffec99' },
  added: { stroke: '#2f9e44', bg: '#b2f2bb' },
  deleted: { stroke: '#e03131', bg: '#ffc9c9' },
  context: { stroke: '#868e96', bg: '#f1f3f5' },
  neutral: { stroke: '#1971c2', bg: '#d0ebff' },
  db: { stroke: '#6741d9', bg: '#e5dbff' },
  terminal: { stroke: '#343a40', bg: '#e9ecef' },
  edge: { stroke: '#495057', bg: 'transparent' },
};

const FONT_SIZE = 16;
const LINE_HEIGHT = 1.25;
const FONT_FAMILY = 2; // Helvetica ("Normal"): available in every Excalidraw version

/** Deterministic 31-bit hash, used for seeds/nonces so output is reproducible. */
function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 2147483647 || 1;
}

// CJK characters count as ~1em so labels in Chinese/Japanese stay inside their boxes.
const textW = (t, size) => Math.ceil([...String(t)].reduce((w, ch) => w + (isWide(ch) ? 1 : /[ilj.,:;'|!]/.test(ch) ? 0.3 : /[A-Z0-9MW]/.test(ch) ? 0.68 : 0.56), 0) * size);

function base(id, type, x, y, w, h, extra = {}) {
  return {
    id, type, x: round(x), y: round(y), width: round(w), height: round(h), angle: 0,
    strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid',
    roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: null,
    seed: hash(`${id}:seed`), version: 1, versionNonce: hash(`${id}:nonce`), isDeleted: false,
    boundElements: null, updated: 1, link: null, locked: false,
    ...extra,
  };
}
const round = (n) => Math.round(n * 100) / 100;

function textEl(id, text, cx, cy, { containerId = null, size = FONT_SIZE, color = '#1e1e1e', align = 'center' } = {}) {
  const lines = String(text).split('\n');
  const w = Math.max(...lines.map((l) => textW(l, size))) || 1;
  const h = lines.length * size * LINE_HEIGHT;
  const x = align === 'center' ? cx - w / 2 : cx;
  return base(id, 'text', x, cy - h / 2, w, h, {
    strokeColor: color, strokeWidth: 1, text, originalText: text, fontSize: size, fontFamily: FONT_FAMILY,
    textAlign: align, verticalAlign: 'middle', containerId, autoResize: true, lineHeight: LINE_HEIGHT,
  });
}

/** @param {import('./diagrams.js').Scene} scene */
export function sceneToExcalidraw(scene) {
  const els = [];
  const byId = new Map();
  const shapeType = { rect: 'rectangle', io: 'rectangle', ellipse: 'ellipse', diamond: 'diamond' };

  // Title
  els.push(textEl(`${scene.id}:title`, `${scene.title}  [${scene.sourceLabel || scene.source}]`, 0, -28, { size: 20, align: 'left' }));

  for (const l of scene.lines) {
    const [x0, y0] = l.points[0];
    const pts = l.points.map(([x, y]) => [round(x - x0), round(y - y0)]);
    const { w, h } = bbox(pts);
    els.push(base(l.id, 'line', x0, y0, w, h, {
      strokeColor: PALETTE.context.stroke, strokeWidth: 1, strokeStyle: l.dashed ? 'dashed' : 'solid', roundness: null,
      points: pts, lastCommittedPoint: null, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null,
    }));
  }

  for (const s of scene.shapes) {
    const c = PALETTE[s.tone] || PALETTE.neutral;
    const textId = `${s.id}:text`;
    const el = base(s.id, shapeType[s.shape] || 'rectangle', s.x, s.y, s.w, s.h, {
      strokeColor: c.stroke, backgroundColor: c.bg, roundness: s.shape === 'diamond' ? { type: 2 } : { type: 3 },
      boundElements: [{ id: textId, type: 'text' }],
      strokeStyle: s.tone === 'context' ? 'dashed' : 'solid',
    });
    els.push(el);
    byId.set(s.id, el);
    const label = s.lines.join('\n');
    // Shrink font for long labels so text stays inside the container
    const longest = Math.max(...s.lines.map((l) => textW(l, FONT_SIZE)));
    const inner = s.shape === 'diamond' ? s.w * 0.6 : s.shape === 'ellipse' ? s.w * 0.75 : s.w - 10;
    const size = longest > inner ? Math.max(10, Math.floor(FONT_SIZE * inner / longest)) : FONT_SIZE;
    els.push(textEl(textId, label, s.x + s.w / 2, s.y + s.h / 2, { containerId: s.id, size, color: '#1e1e1e' }));
  }

  for (const a of scene.arrows) {
    const [x0, y0] = a.points[0];
    const pts = a.points.map(([x, y]) => [round(x - x0), round(y - y0)]);
    const { w, h } = bbox(pts);
    const c = a.tone === 'changed' ? PALETTE.changed : PALETTE.edge;
    const arrow = base(a.id, 'arrow', x0, y0, w, h, {
      strokeColor: c.stroke, strokeStyle: a.dashed ? 'dashed' : 'solid', roundness: pts.length > 2 ? null : { type: 2 },
      points: pts, lastCommittedPoint: null,
      startBinding: a.from && byId.has(a.from) ? { elementId: a.from, focus: 0, gap: 4 } : null,
      endBinding: a.to && byId.has(a.to) ? { elementId: a.to, focus: 0, gap: 4 } : null,
      startArrowhead: null, endArrowhead: 'arrow', elbowed: false,
      boundElements: null,
    });
    for (const end of [arrow.startBinding, arrow.endBinding]) {
      if (!end) continue;
      const target = byId.get(end.elementId);
      if (!target.boundElements.some((b) => b.id === a.id)) target.boundElements.push({ id: a.id, type: 'arrow' });
    }
    els.push(arrow);
    if (a.label && a.labelAt) {
      // Why: a label bound to an arrow cuts the line where it sits; on a sequence message that
      // hides most of the arrow, so these labels float just above the line instead.
      const [lx, ly] = a.labelAt;
      const align = a.labelAnchor === 'start' ? 'left' : 'center';
      els.push(textEl(`${a.id}:label`, a.label, lx, ly - 6, { size: 14, color: c.stroke, align }));
    } else if (a.label) {
      const textId = `${a.id}:label`;
      arrow.boundElements = [{ id: textId, type: 'text' }];
      const [mx, my] = polyMid(a.points);
      els.push(textEl(textId, a.label, mx, my, { containerId: a.id, size: 14, color: c.stroke }));
    }
  }

  return {
    type: 'excalidraw',
    version: 2,
    source: 'delivery-lens',
    elements: els,
    appState: { viewBackgroundColor: '#ffffff', gridSize: null },
    files: {},
  };
}

function bbox(pts) {
  const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

function polyMid(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  let half = total / 2;
  for (let i = 1; i < points.length; i++) {
    const seg = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    if (half <= seg) { const t = seg ? half / seg : 0; return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t]; }
    half -= seg;
  }
  return points[0];
}

/**
 * Structural validation of an Excalidraw scene (used by tests and by `render`
 * as a self-check). Returns a list of problems; empty means valid.
 */
export function validateExcalidraw(doc) {
  const errs = [];
  if (doc?.type !== 'excalidraw') errs.push('type must be "excalidraw"');
  if (doc?.version !== 2) errs.push('version must be 2');
  if (!Array.isArray(doc?.elements)) return errs.concat('elements must be an array');
  if (typeof doc.appState !== 'object') errs.push('appState must be an object');
  if (typeof doc.files !== 'object') errs.push('files must be an object');
  const ids = new Map();
  for (const e of doc.elements) {
    if (ids.has(e.id)) errs.push(`duplicate id ${e.id}`);
    ids.set(e.id, e);
  }
  const required = ['id', 'type', 'x', 'y', 'width', 'height', 'angle', 'strokeColor', 'backgroundColor', 'fillStyle', 'strokeWidth', 'strokeStyle', 'roughness', 'opacity', 'groupIds', 'seed', 'version', 'versionNonce', 'isDeleted'];
  for (const e of doc.elements) {
    for (const k of required) if (!(k in e)) errs.push(`${e.id}: missing ${k}`);
    for (const k of ['x', 'y', 'width', 'height']) if (!Number.isFinite(e[k])) errs.push(`${e.id}: ${k} not finite`);
    if (e.type === 'text') {
      for (const k of ['text', 'originalText', 'fontSize', 'fontFamily', 'textAlign', 'verticalAlign', 'lineHeight']) if (!(k in e)) errs.push(`${e.id}: text missing ${k}`);
      if (e.containerId) {
        const c = ids.get(e.containerId);
        if (!c) errs.push(`${e.id}: containerId ${e.containerId} not found`);
        else if (!(c.boundElements || []).some((b) => b.id === e.id && b.type === 'text')) errs.push(`${e.id}: container ${c.id} does not list it in boundElements`);
      }
    }
    if (e.type === 'arrow' || e.type === 'line') {
      if (!Array.isArray(e.points) || e.points.length < 2) errs.push(`${e.id}: needs >= 2 points`);
      else if (e.points[0][0] !== 0 || e.points[0][1] !== 0) errs.push(`${e.id}: first point must be [0,0]`);
      for (const end of ['startBinding', 'endBinding']) {
        const b = e[end];
        if (!b) continue;
        const t = ids.get(b.elementId);
        if (!t) errs.push(`${e.id}: ${end} -> missing ${b.elementId}`);
        else if (!(t.boundElements || []).some((x) => x.id === e.id && x.type === 'arrow')) errs.push(`${e.id}: ${b.elementId} does not list the arrow in boundElements`);
        else if (!['rectangle', 'ellipse', 'diamond', 'text', 'image', 'frame', 'embeddable', 'iframe', 'magicframe'].includes(t.type)) errs.push(`${e.id}: ${end} target type ${t.type} is not bindable`);
      }
    }
    for (const b of e.boundElements || []) {
      const t = ids.get(b.id);
      if (!t) errs.push(`${e.id}: boundElements -> missing ${b.id}`);
      else if (b.type === 'text' && t.containerId !== e.id) errs.push(`${e.id}: bound text ${b.id} has containerId ${t.containerId}`);
      else if (b.type === 'arrow' && t.startBinding?.elementId !== e.id && t.endBinding?.elementId !== e.id) errs.push(`${e.id}: bound arrow ${b.id} is not bound back`);
    }
  }
  return errs;
}
