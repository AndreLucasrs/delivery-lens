// Narrative validation: a small JSON Schema subset validator (enough for
// schema/narrative.schema.json) plus semantic checks the schema cannot express.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SCHEMA_PATH = fileURLToPath(new URL('../schema/narrative.schema.json', import.meta.url));
let cached;
export function loadSchema() {
  cached ??= JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
  return cached;
}

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);

/**
 * Validate `value` against a JSON Schema subset: type, const, enum, required,
 * properties, additionalProperties(false), items, minItems, minLength, pattern, $ref (#/...).
 * @returns {string[]} errors as "path: message"
 */
export function validateSchema(value, schema, root = schema, path = '$') {
  const errors = [];
  if (schema.$ref) {
    const target = schema.$ref.replace(/^#\//, '').split('/').reduce((o, k) => o?.[k], root);
    if (!target) return [`${path}: unresolvable $ref ${schema.$ref}`];
    return validateSchema(value, target, root, path);
  }
  if ('const' in schema && value !== schema.const) errors.push(`${path}: must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')} (got ${JSON.stringify(value)})`);
  if (schema.type) {
    const t = typeOf(value);
    const ok = schema.type === t || (schema.type === 'number' && t === 'integer');
    if (!ok) return errors.concat(`${path}: expected ${schema.type}, got ${t}`);
  }
  if (typeof value === 'string') {
    if (schema.minLength != null && value.length < schema.minLength) errors.push(`${path}: must not be empty`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${path}: must match ${schema.pattern} (got ${JSON.stringify(value)})`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) errors.push(`${path}: needs at least ${schema.minItems} item(s)`);
    if (schema.items) value.forEach((v, i) => errors.push(...validateSchema(v, schema.items, root, `${path}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const r of schema.required || []) if (!(r in value)) errors.push(`${path}: missing required property "${r}"`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties?.[k]) errors.push(...validateSchema(v, schema.properties[k], root, `${path}.${k}`));
      else if (schema.additionalProperties === false) errors.push(`${path}: unknown property "${k}"`);
    }
  }
  return errors;
}

/**
 * Full validation. Errors block rendering; warnings are shown in the report.
 * @param {any} narrative
 * @param {{ files?: { path: string, oldPath?: string|null }[] }} [extraction]
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function validateNarrative(narrative, extraction) {
  const errors = validateSchema(narrative, loadSchema());
  const warnings = [];
  if (errors.length) return { errors, warnings };

  const uniq = (list, label, path) => {
    const seen = new Set();
    for (const id of list) { if (seen.has(id)) errors.push(`${path}: duplicate ${label} id "${id}"`); seen.add(id); }
    return seen;
  };
  uniq((narrative.flows || []).map((f) => f.id), 'flow', '$.flows');
  uniq((narrative.flowcharts || []).map((f) => f.id), 'flowchart', '$.flowcharts');
  (narrative.flows || []).forEach((f, i) => {
    const ids = uniq(f.participants.map((p) => p.id), 'participant', `$.flows[${i}].participants`);
    f.steps.forEach((s, j) => {
      for (const end of ['from', 'to']) if (!ids.has(s[end])) errors.push(`$.flows[${i}].steps[${j}].${end}: unknown participant "${s[end]}" (declare it in participants)`);
    });
  });
  (narrative.flowcharts || []).forEach((f, i) => {
    const ids = uniq(f.nodes.map((n) => n.id), 'node', `$.flowcharts[${i}].nodes`);
    f.edges.forEach((e, j) => {
      for (const end of ['from', 'to']) if (!ids.has(e[end])) errors.push(`$.flowcharts[${i}].edges[${j}].${end}: unknown node "${e[end]}"`);
    });
  });

  // Cited files should exist in the diff (warning: they may be legitimately unchanged context).
  if (extraction?.files) {
    const known = new Set(extraction.files.flatMap((f) => [f.path, f.oldPath].filter(Boolean)));
    const cited = new Set();
    const walk = (v, p) => {
      if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}[${i}]`));
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) {
        if (k === 'files' && Array.isArray(x)) x.forEach((f) => { const clean = f.replace(/[:#]L?\d+(-\d+)?$/, ''); if (!known.has(clean)) cited.add(clean); });
        else walk(x, `${p}.${k}`);
      }
    };
    walk(narrative, '$');
    for (const f of [...cited].sort()) warnings.push(`cited file not in the diff: ${f}`);
  }
  return { errors, warnings };
}
