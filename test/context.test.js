import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readContext, gateResult, reviewVerdict } from '../src/context.js';
import { tempDir } from './helpers.js';

test('gate results', () => {
  assert.equal(gateResult('gate: pass\n...'), 'pass');
  assert.equal(gateResult('result=FAILED'), 'fail');
  assert.equal(gateResult('npm test\nexit code 0'), 'pass');
  assert.equal(gateResult('process exited with code 2'), 'fail');
  assert.equal(gateResult('tests 10\n3 failed'), 'fail');
  assert.equal(gateResult('12 passing, 0 failing'), 'pass');
  assert.equal(gateResult('just some text'), 'unknown');
  assert.equal(gateResult(null), 'unknown');
});

test('review verdicts', () => {
  assert.equal(reviewVerdict('# R\n\nVerdict: REQUEST_CHANGES'), 'changes');
  assert.equal(reviewVerdict('**Verdict:** approve'), 'approve');
  assert.equal(reviewVerdict('Veredito: aprovado'), 'approve');
  assert.equal(reviewVerdict('Decision: comment'), 'comment');
  assert.equal(reviewVerdict('LGTM'), 'approve');
  assert.equal(reviewVerdict('hmm'), 'unknown');
});

test('reads the example factory job', () => {
  const ctx = readContext(fileURLToPath(new URL('../examples/factory-job', import.meta.url)));
  assert.equal(ctx.job.id, 'job-0001');
  assert.match(ctx.intake, /Intake/);
  assert.equal(ctx.rounds.length, 2);
  assert.equal(ctx.rounds[0].gateResult, 'fail');
  assert.equal(ctx.rounds[0].reviews[0].verdict, 'changes');
  assert.equal(ctx.rounds[1].gateResult, 'pass');
  assert.deepEqual(ctx.rounds[1].reviews.map((r) => [r.name, r.verdict]), [['architecture', 'approve'], ['security', 'approve']]);
  assert.match(ctx.decision, /Merged/);
});

test('missing files are fine; rounds sort numerically', () => {
  const d = tempDir();
  try {
    mkdirSync(join(d, 'round-10'));
    mkdirSync(join(d, 'round-2'));
    writeFileSync(join(d, 'round-2', 'build.md'), 'b');
    writeFileSync(join(d, 'job.json'), '{broken');
    const ctx = readContext(d);
    assert.deepEqual(ctx.rounds.map((r) => r.n), [2, 10]);
    assert.equal(ctx.rounds[0].gateResult, 'missing');
    assert.equal(ctx.spec, null);
    assert.deepEqual(ctx.job, { parseError: true });
  } finally { rmSync(d, { recursive: true, force: true }); }
  assert.equal(readContext('/nonexistent/path/xyz'), null);
});
