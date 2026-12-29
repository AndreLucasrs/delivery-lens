#!/usr/bin/env node
// delivery-lens CLI: extract | render | run | validate
import { parseArgs } from 'node:util';
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { extract } from '../src/extract/index.js';
import { render, NarrativeError } from '../src/render/index.js';
import { validateNarrative } from '../src/narrative.js';
import { VERSION } from '../src/version.js';
import { LANGS, resolveLang } from '../src/render/i18n.js';

const HELP = `delivery-lens ${VERSION} — visual review of what was delivered between two git revisions

Usage:
  delivery-lens extract  [--repo <path>] [--base <rev>] [--head <rev>] [--worktree]
                         [--provider auto|github|gitlab|azure|bitbucket|gitea|none] [--out extraction.json]
  delivery-lens render   --extraction <extraction.json> [--narrative <narrative.json>]
                         [--context <factory-job-dir>] [--out-dir <dir>] [--lang <code>]
  delivery-lens run      extract + render in one go (accepts the options of both; --out-dir default ./delivery-lens-out)
  delivery-lens validate <narrative.json> [--extraction <extraction.json>]

Defaults: --repo .  --head HEAD  --base merge-base(head, remote default branch)  --lang pt
--lang: ${LANGS.join(' | ')} (region variants like pt-PT, en-GB, zh-TW map to the base language;
        unknown codes fall back to en). Only the report chrome is translated; the narrative is shown as written.
Exit codes: 0 ok, 1 usage/runtime error, 2 invalid narrative.`;

const options = {
  repo: { type: 'string', default: '.' },
  base: { type: 'string' },
  head: { type: 'string', default: 'HEAD' },
  worktree: { type: 'boolean', default: false },
  provider: { type: 'string', default: 'auto' },
  out: { type: 'string' },
  extraction: { type: 'string' },
  narrative: { type: 'string' },
  context: { type: 'string' },
  'out-dir': { type: 'string' },
  lang: { type: 'string', default: 'pt' },
  help: { type: 'boolean', short: 'h', default: false },
  version: { type: 'boolean', short: 'v', default: false },
};

async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options, allowPositionals: true, strict: true });
  } catch (e) {
    console.error(`${e.message}\n\n${HELP}`);
    return 1;
  }
  const { values: o, positionals } = parsed;
  if (o.version) { console.log(VERSION); return 0; }
  const cmd = positionals[0];
  if (o.help || !cmd) { console.log(HELP); return cmd || o.help ? 0 : 1; }

  const doExtract = async () => {
    const ex = await extract({ repo: resolve(o.repo), base: o.base, head: o.head, worktree: o.worktree, provider: o.provider });
    const p = ex.provider;
    console.error(`extract: ${ex.stats.files} files, +${ex.stats.additions} -${ex.stats.deletions}, ${ex.modules.length} modules (base ${ex.range.base.slice(0, 8)}: ${ex.range.baseReason})`);
    console.error(`provider: ${ex.repo.provider}${p ? (p.available ? ` (PR/MR #${p.pr.number} via ${p.via})` : ` (metadata unavailable: ${p.reason})`) : ' (skipped)'}`);
    return ex;
  };
  const doRender = (extraction, outDir) => {
    const L = resolveLang(o.lang);
    if (!L.known) console.error(`warning: unknown --lang "${o.lang}"; using en (supported: ${LANGS.join(', ')})`);
    const r = render({ extraction, narrative: o.narrative, context: o.context, outDir, lang: L.lang });
    for (const w of r.warnings) console.error(`warning: ${w}`);
    console.log(r.reportPath);
    for (const d of r.diagrams) console.log(d);
  };

  try {
    switch (cmd) {
      case 'extract': {
        const ex = await doExtract();
        const json = JSON.stringify(ex, null, 2);
        if (o.out) { mkdirSync(dirname(resolve(o.out)), { recursive: true }); writeFileSync(o.out, json); console.log(resolve(o.out)); }
        else process.stdout.write(json + '\n');
        return 0;
      }
      case 'render': {
        if (!o.extraction) { console.error('render: --extraction is required'); return 1; }
        doRender(o.extraction, o['out-dir'] || dirname(resolve(o.extraction)));
        return 0;
      }
      case 'run': {
        const outDir = resolve(o['out-dir'] || 'delivery-lens-out');
        const ex = await doExtract();
        mkdirSync(outDir, { recursive: true });
        writeFileSync(join(outDir, 'extraction.json'), JSON.stringify(ex, null, 2));
        console.log(join(outDir, 'extraction.json'));
        doRender(ex, outDir);
        return 0;
      }
      case 'validate': {
        const file = positionals[1] || o.narrative;
        if (!file) { console.error('validate: pass the narrative.json path'); return 1; }
        const narrative = JSON.parse(readFileSync(file, 'utf8'));
        const ex = o.extraction ? JSON.parse(readFileSync(o.extraction, 'utf8')) : undefined;
        const v = validateNarrative(narrative, ex);
        for (const w of v.warnings) console.error(`warning: ${w}`);
        if (v.errors.length) { console.error(`invalid narrative ${file}:\n  - ${v.errors.join('\n  - ')}`); return 2; }
        console.log(`ok: ${file}`);
        return 0;
      }
      default:
        console.error(`unknown command "${cmd}"\n\n${HELP}`);
        return 1;
    }
  } catch (e) {
    if (e instanceof NarrativeError) { console.error(e.message); return 2; }
    console.error(`error: ${e.message}`);
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
