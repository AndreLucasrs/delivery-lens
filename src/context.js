// Factory job directory reader (--context <dir>). Every file is optional.
//   job.json, intake.md, spec.md, round-N/{build.md,gate.txt,review-*.md}, decision.md
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MAX = 200 * 1024;

function readText(p) {
  try {
    if (!existsSync(p) || !statSync(p).isFile()) return null;
    const s = readFileSync(p, 'utf8');
    return s.length > MAX ? s.slice(0, MAX) + '\n…(truncated)' : s;
  } catch { return null; }
}

/** pass | fail | unknown from a gate log. */
export function gateResult(text) {
  if (!text) return 'unknown';
  const head = text.slice(0, 4000);
  const explicit = head.match(/^\s*(?:gate|result|status|verdict)\s*[:=]\s*(\w+)/im);
  const word = (explicit?.[1] || '').toLowerCase();
  if (/^(pass|passed|ok|green|success|succeeded)$/.test(word)) return 'pass';
  if (/^(fail|failed|red|error|failure)$/.test(word)) return 'fail';
  if (/exit(?:ed)?(?: with)?(?: code)?\s*[:=]?\s*0\b/i.test(head)) return 'pass';
  if (/exit(?:ed)?(?: with)?(?: code)?\s*[:=]?\s*[1-9]\d*/i.test(head)) return 'fail';
  if (/\b(FAIL(ED)?|ERROR)\b/.test(head) || /\b[1-9]\d* (failed|failing)\b/i.test(head)) return 'fail';
  if (/\b(PASS(ED)?|OK)\b/.test(head) || /\b0 (failed|failing)\b/i.test(head) || /all (checks|tests) pass/i.test(head)) return 'pass';
  return 'unknown';
}

/** approve | changes | comment | unknown from a reviewer markdown. */
export function reviewVerdict(text) {
  if (!text) return 'unknown';
  const m = text.match(/^\s*(?:\*\*)?(?:verdict|veredito|decision|decisão|status)(?:\*\*)?\s*[:=]\s*(?:\*\*)?\s*([\w -]+)/im);
  const v = (m?.[1] || text.slice(0, 600)).toLowerCase();
  if (/request[_ -]?changes|changes[_ -]?requested|reject|block|reprov|needs[_ -]?work/.test(v)) return 'changes';
  if (/approv|lgtm|accept|aprovad|pass/.test(v)) return 'approve';
  if (/comment/.test(v)) return 'comment';
  return 'unknown';
}

/**
 * @param {string} dir
 * @returns {null | { job: any, intake: string|null, spec: string|null, decision: string|null, rounds: { n: number, build: string|null, gate: string|null, gateResult: string, reviews: { name: string, text: string, verdict: string }[] }[], source: string }}
 */
export function readContext(dir) {
  if (!dir || !existsSync(dir)) return null;
  let job = null;
  const jobText = readText(join(dir, 'job.json'));
  if (jobText) { try { job = JSON.parse(jobText); } catch { job = { parseError: true }; } }
  const rounds = [];
  for (const name of readdirSync(dir).sort()) {
    const m = name.match(/^round-(\d+)$/);
    if (!m) continue;
    const rd = join(dir, name);
    if (!statSync(rd).isDirectory()) continue;
    const gate = readText(join(rd, 'gate.txt'));
    const reviews = readdirSync(rd).filter((f) => /^review-.*\.md$/.test(f)).sort().map((f) => {
      const text = readText(join(rd, f));
      return { name: f.replace(/^review-|\.md$/g, ''), text, verdict: reviewVerdict(text) };
    });
    rounds.push({ n: Number(m[1]), build: readText(join(rd, 'build.md')), gate, gateResult: gate === null ? 'missing' : gateResult(gate), reviews });
  }
  rounds.sort((a, b) => a.n - b.n);
  return {
    job,
    intake: readText(join(dir, 'intake.md')),
    spec: readText(join(dir, 'spec.md')),
    decision: readText(join(dir, 'decision.md')),
    rounds,
    source: 'factory',
  };
}
