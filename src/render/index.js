// Render orchestration: read inputs, validate, write report.html + diagrams/*.excalidraw.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { validateNarrative } from '../narrative.js';
import { readContext } from '../context.js';
import { renderReport } from './report.js';
import { validateExcalidraw } from './excalidraw.js';

export class NarrativeError extends Error {
  constructor(file, errors) {
    super(`narrative ${file} is invalid:\n  - ${errors.join('\n  - ')}`);
    this.errors = errors;
  }
}

function readJson(path, label) {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch { throw new Error(`cannot read ${label}: ${path}`); }
  try { return JSON.parse(text); } catch (e) { throw new Error(`${label} ${path} is not valid JSON: ${e.message}`); }
}

/**
 * @param {{ extraction: string|object, narrative?: string|null, context?: string|null, outDir: string, lang?: string }} opts
 */
export function render(opts) {
  const extraction = typeof opts.extraction === 'string' ? readJson(opts.extraction, 'extraction') : opts.extraction;
  if (extraction?.schemaVersion !== '1' || !Array.isArray(extraction.files)) throw new Error('extraction does not look like delivery-lens extraction.json (schemaVersion "1")');
  let narrative = null;
  let warnings = [];
  if (opts.narrative) {
    narrative = typeof opts.narrative === 'string' ? readJson(opts.narrative, 'narrative') : opts.narrative;
    const v = validateNarrative(narrative, extraction);
    if (v.errors.length) throw new NarrativeError(typeof opts.narrative === 'string' ? opts.narrative : '(object)', v.errors);
    warnings = v.warnings;
  }
  const context = opts.context ? readContext(resolve(opts.context)) : null;
  if (opts.context && !context) warnings.push(`context dir not found: ${opts.context}`);

  const { html, diagrams } = renderReport({ extraction, narrative, context, warnings, lang: opts.lang || 'pt' });
  const outDir = resolve(opts.outDir);
  const dDir = join(outDir, 'diagrams');
  mkdirSync(dDir, { recursive: true });
  const written = [];
  for (const d of diagrams) {
    const problems = validateExcalidraw(d.excalidraw);
    if (problems.length) throw new Error(`internal: invalid excalidraw for ${d.id}: ${problems.slice(0, 5).join('; ')}`);
    const p = join(dDir, `${d.id}.excalidraw`);
    writeFileSync(p, JSON.stringify(d.excalidraw, null, 2));
    written.push(p);
  }
  const reportPath = join(outDir, 'report.html');
  writeFileSync(reportPath, html);
  return { reportPath, diagrams: written, warnings };
}

