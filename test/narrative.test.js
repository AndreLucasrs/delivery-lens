import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateNarrative, validateSchema, loadSchema } from '../src/narrative.js';

const sample = () => JSON.parse(readFileSync(new URL('../examples/narrative.example.json', import.meta.url), 'utf8'));

test('example narrative is valid', () => {
  const v = validateNarrative(sample());
  assert.deepEqual(v.errors, []);
});

test('schema file is itself well-formed JSON Schema subset', () => {
  const s = loadSchema();
  assert.equal(s.type, 'object');
  assert.ok(s.$defs.files);
  assert.deepEqual(validateSchema({ version: '1', summary: { delivered: 'x' } }, s), []);
});

test('clear errors for structural problems', () => {
  const n = sample();
  delete n.summary;
  n.extra = true;
  n.risks[0].severity = 'critical';
  n.flows[0].participants = [n.flows[0].participants[0]];
  const { errors } = validateNarrative(n);
  assert.ok(errors.includes('$: missing required property "summary"'), errors.join('\n'));
  assert.ok(errors.includes('$: unknown property "extra"'));
  assert.ok(errors.some((e) => e.startsWith('$.risks[0].severity: must be one of "low", "medium", "high"')));
  assert.ok(errors.includes('$.flows[0].participants: needs at least 2 item(s)'));
});

test('semantic errors: unknown participants/nodes, duplicate ids', () => {
  const n = sample();
  n.flows[0].steps.push({ from: 'api', to: 'cache', message: 'GET' });
  n.flowcharts[0].edges.push({ from: 'save', to: 'nowhere' });
  n.flowcharts.push({ ...n.flowcharts[0] });
  const { errors } = validateNarrative(n);
  assert.ok(errors.some((e) => e.includes('unknown participant "cache"')), errors.join('\n'));
  assert.ok(errors.some((e) => e.includes('unknown node "nowhere"')));
  assert.ok(errors.some((e) => e.includes('duplicate flowchart id "order-validation"')));
});

test('bad id pattern and wrong types', () => {
  const n = sample();
  n.flows[0].id = 'has spaces';
  n.summary.gaps = 'not an array';
  const { errors } = validateNarrative(n);
  assert.ok(errors.some((e) => e.startsWith('$.flows[0].id: must match')));
  assert.ok(errors.includes('$.summary.gaps: expected array, got string'));
});

test('cited files outside the diff become warnings', () => {
  const ex = { files: [{ path: 'server/routes.js' }, { path: 'docs/new.md', oldPath: 'docs/old.md' }] };
  const n = { version: '1', summary: { delivered: 'x' }, highlights: [{ title: 'h', files: ['server/routes.js:12', 'docs/old.md', 'src/ghost.ts'] }] };
  const v = validateNarrative(n, ex);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings, ['cited file not in the diff: src/ghost.ts']);
});
