// Scene -> inline SVG. Colours come from CSS classes defined in report.html, so
// the same SVG follows light/dark mode.
import { esc } from './html-util.js';

function pathD(points, radius = 8) {
  if (points.length < 3) return `M${points.map((p) => p.map(r).join(' ')).join(' L')}`;
  let d = `M${r(points[0][0])} ${r(points[0][1])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1];
    const [cx, cy] = points[i];
    const [nx, ny] = points[i + 1];
    const d1 = Math.hypot(cx - px, cy - py);
    const d2 = Math.hypot(nx - cx, ny - cy);
    const rr = Math.min(radius, d1 / 2, d2 / 2);
    const ax = cx - ((cx - px) / (d1 || 1)) * rr; const ay = cy - ((cy - py) / (d1 || 1)) * rr;
    const bx = cx + ((nx - cx) / (d2 || 1)) * rr; const by = cy + ((ny - cy) / (d2 || 1)) * rr;
    d += ` L${r(ax)} ${r(ay)} Q${r(cx)} ${r(cy)} ${r(bx)} ${r(by)}`;
  }
  const last = points[points.length - 1];
  return `${d} L${r(last[0])} ${r(last[1])}`;
}
const r = (n) => Math.round(n * 10) / 10;

function shapeSvg(s) {
  const { x, y, w, h } = s;
  switch (s.shape) {
    case 'ellipse': return `<ellipse cx="${r(x + w / 2)}" cy="${r(y + h / 2)}" rx="${r(w / 2)}" ry="${r(h / 2)}"/>`;
    case 'diamond': return `<polygon points="${r(x + w / 2)},${r(y)} ${r(x + w)},${r(y + h / 2)} ${r(x + w / 2)},${r(y + h)} ${r(x)},${r(y + h / 2)}"/>`;
    case 'io': return `<polygon points="${r(x + 12)},${r(y)} ${r(x + w)},${r(y)} ${r(x + w - 12)},${r(y + h)} ${r(x)},${r(y + h)}"/>`;
    default: return `<rect x="${r(x)}" y="${r(y)}" width="${r(w)}" height="${r(h)}" rx="8"/>`;
  }
}

/** @param {import('./diagrams.js').Scene} scene */
export function sceneToSvg(scene) {
  const mid = `dl-ah-${scene.id.replace(/[^\w-]/g, '-')}`;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" class="dl-svg dl-${scene.kind}" viewBox="0 0 ${scene.width} ${scene.height}" width="${scene.width}" height="${scene.height}" role="img" aria-label="${esc(scene.title)}">`);
  out.push(`<defs><marker id="${mid}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="dl-ah" d="M0 0 L10 5 L0 10 z"/></marker>`);
  out.push(`<marker id="${mid}-c" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="dl-ah dl-ah-changed" d="M0 0 L10 5 L0 10 z"/></marker></defs>`);
  for (const l of scene.lines) out.push(`<path class="dl-lifeline" d="${pathD(l.points)}"${l.dashed ? ' stroke-dasharray="4 4"' : ''}/>`);
  for (const a of scene.arrows) {
    const marker = a.tone === 'changed' ? `${mid}-c` : mid;
    out.push(`<path class="dl-edge dl-edge-${a.tone || 'edge'}" d="${pathD(a.points)}"${a.dashed ? ' stroke-dasharray="6 4"' : ''} marker-end="url(#${marker})"/>`);
  }
  for (const s of scene.shapes) {
    const lh = 17;
    const total = s.lines.length * lh;
    const y0 = s.y + s.h / 2 - total / 2 + 12;
    const texts = s.lines.map((t, i) => `<text x="${r(s.x + s.w / 2)}" y="${r(y0 + i * lh)}" class="${i === 0 ? 'dl-t1' : 'dl-t2'}" text-anchor="middle">${esc(t)}</text>`).join('');
    out.push(`<g class="dl-node dl-${s.tone}"><title>${esc(s.title || s.lines[0])}</title>${shapeSvg(s)}${texts}</g>`);
  }
  for (const a of scene.arrows) {
    if (!a.label) continue;
    let [lx, ly] = a.labelAt || midpoint(a.points);
    const anchor = a.labelAnchor || 'middle';
    out.push(`<text class="dl-elabel${a.tone === 'changed' ? ' dl-elabel-changed' : ''}" x="${r(lx)}" y="${r(ly)}" text-anchor="${anchor}">${esc(a.label)}</text>`);
  }
  for (const t of scene.texts) out.push(`<text class="dl-t2" x="${r(t.x)}" y="${r(t.y)}" text-anchor="${t.anchor}">${esc(t.text)}</text>`);
  out.push('</svg>');
  return out.join('');
}

export function midpoint(points) {
  // midpoint along the polyline length
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  let half = total / 2;
  for (let i = 1; i < points.length; i++) {
    const seg = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    if (half <= seg) {
      const t = seg ? half / seg : 0;
      return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t - 5];
    }
    half -= seg;
  }
  return points[0];
}
