// Layer 2: extraction.json (+ narrative.json, + factory context) -> report.html.
// One self-contained file: inline CSS/JS/SVG, no network, light + dark.
import { esc, markdown, safeHref } from './html-util.js';
import { sceneToSvg } from './svg.js';
import { sceneToExcalidraw } from './excalidraw.js';
import { focusedGrouping, architectureScene, fileGraphScene, groupedFileGraphScene, groupedArchitectureScene, isDense, sequenceScene, flowchartScene, timelineScene } from './diagrams.js';
import { localize } from './i18n.js';
import { STYLE, SCRIPT } from './assets.js';

const short = (sha) => (sha && /^[0-9a-f]{40}$/.test(sha) ? sha.slice(0, 8) : sha || '?');

/**
 * @param {{ extraction: any, narrative?: any, context?: any, warnings?: string[], lang?: string }} input
 * @returns {{ html: string, diagrams: { id: string, title: string, source: string, excalidraw: object }[] }}
 */
export function renderReport({ extraction: ex, narrative = null, context = null, warnings = [], lang = 'pt' }) {
  const T = localize(lang);
  const num = T.num;
  const scenes = [];
  // Dense graphs (> DENSE_EDGES drawn edges) get a grouped view by default; the
  // full one stays in the HTML (collapsed) and is exported to .excalidraw too.
  const arch = architectureScene(ex, { T });
  const archGrouped = isDense(arch) ? groupedArchitectureScene(ex, { T }) : null;
  if (archGrouped) scenes.push(archGrouped);
  scenes.push(arch);
  const fg = fileGraphScene(ex, { T });
  const fgGrouped = isDense(fg) ? groupedFileGraphScene(ex, { T }) : null;
  if (fgGrouped) scenes.push(fgGrouped);
  if (fg) scenes.push(fg);
  const seqs = (narrative?.flows || []).map(sequenceScene);
  const fcs = (narrative?.flowcharts || []).map(flowchartScene);
  const tl = timelineScene(context, T);
  scenes.push(...seqs, ...fcs);
  if (tl) scenes.push(tl);
  const srcLabel = { extracted: T.extracted, inferred: T.inferred, provider: T.providerSrc, factory: T.factory };
  for (const s of scenes) s.sourceLabel = srcLabel[s.source] || s.source;
  const diagrams = scenes.map((s) => ({ id: s.id, title: s.title, source: s.source, excalidraw: sceneToExcalidraw(s) }));
  const exById = new Map(diagrams.map((d) => [d.id, d.excalidraw]));

  const badge = (src) => {
    const label = { extracted: T.extracted, inferred: T.inferred, provider: T.providerSrc, factory: T.factory }[src] || src;
    return `<span class="badge badge-${esc(src)}" title="${esc({ extracted: T.legendExtracted, inferred: T.legendInferred, provider: T.legendProvider, factory: T.legendFactory }[src] || '')}">${esc(label)}</span>`;
  };
  const diagramCard = (scene, hint = '') => {
    const json = JSON.stringify(exById.get(scene.id));
    const href = `data:application/json;charset=utf-8,${encodeURIComponent(json)}`;
    return `<figure class="diagram" data-diagram="${esc(scene.id)}">
<figcaption><span class="dtitle">${esc(scene.title)}</span> ${badge(scene.source)}
<span class="dactions"><button type="button" class="fit-btn" aria-pressed="false">${esc(T.fit)}</button><a class="dl-link" download="${esc(scene.id)}.excalidraw" href="${href}">${esc(T.download)}</a></span></figcaption>
${hint ? `<p class="hint">${esc(hint)}</p>` : ''}${scene.note ? `<p class="hint">${esc(scene.note)}</p>` : ''}
<div class="dscroll">${sceneToSvg(scene)}</div></figure>`;
  };

  const pr = ex.provider?.available ? ex.provider.pr : null;
  const job = context?.job || null;
  const title = pr?.title || job?.title || ex.range?.headCommit?.subject || ex.repo?.name || T.reportTitle;
  const author = pr?.author || ex.range?.headCommit?.author || null;
  const sections = [];

  /* ---------- header ---------- */
  const sysCount = Object.values(ex.systems || {}).reduce((s, l) => s + l.length, 0);
  const kpi = (label, value, cls = '') => `<div class="kpi ${cls}"><div class="kv">${value}</div><div class="kl">${esc(label)}</div></div>`;
  const links = [];
  if (safeHref(pr?.url)) links.push(`<a href="${esc(pr.url)}" rel="noopener noreferrer">${esc(T.openPr)} #${esc(pr.number)}</a>`);
  if (safeHref(ex.repo?.links?.compare) && !ex.range?.worktree) links.push(`<a href="${esc(ex.repo.links.compare)}" rel="noopener noreferrer">${esc(T.compare)}</a>`);
  // Why: a factory card is the whole card text; the chip shows its first line, the rest is in the title.
  const chipLabel = (w) => { const first = String(w).split('\n')[0].trim(); return first.length > 80 ? `${first.slice(0, 79)}…` : first; };
  const workItems = [...(pr?.workItems || []).map((w) => w.title ? `${w.id} ${w.title}` : w.id), ...(job?.card ? [typeof job.card === 'string' ? job.card : (job.card.id || job.card.title || '')] : [])].filter(Boolean);
  const meta = [
    [T.provider, `${esc(ex.repo?.provider || 'unknown')}${ex.repo?.host ? ` · ${esc(ex.repo.host)}` : ''}`],
    [T.range, `<code>${esc(ex.range?.baseRef && !/^[0-9a-f]{40}$/.test(ex.range.baseRef) ? ex.range.baseRef : short(ex.range?.base))}</code> … <code>${esc(ex.range?.worktree ? 'worktree' : (ex.range?.headRef && ex.range.headRef !== 'HEAD' ? ex.range.headRef : short(ex.range?.head)))}</code> <span class="muted">(${esc(short(ex.range?.base))}..${esc(short(ex.range?.head))}; ${esc(ex.range?.baseReason === 'explicit' ? T.baseExplicit : T.fmt('baseReason', { reason: ex.range?.baseReason || '' }))})</span>`],
    ex.repo?.branch ? [T.branch, `<code>${esc(ex.repo.branch)}</code>`] : null,
    author ? [T.author, esc(author)] : null,
    pr?.ci ? [T.ci, `<span class="ci ci-${esc(pr.ci.overall)}">${esc(pr.ci.overall)}</span> <span class="muted">${esc(Object.entries(pr.ci.counts).map(([k, v]) => `${v} ${k}`).join(', '))}</span> ${badge('provider')}`] : null,
    workItems.length ? [T.workItems, workItems.map((w) => `<span class="chip" title="${esc(w)}">${esc(chipLabel(w))}</span>`).join(' ')] : (ex.workItemRefs?.length ? [T.workItems, ex.workItemRefs.map((w) => `<span class="chip">${esc(w)}</span>`).join(' ') + ` ${badge('extracted')}`] : null),
  ].filter(Boolean);
  sections.push(`<header class="hero">
<div class="eyebrow">${esc(T.reportTitle)} · ${esc(ex.repo?.name || '')}</div>
<h1>${esc(title)}</h1>
<dl class="meta">${meta.map(([k, v]) => `<div><dt>${esc(T.jobField[k] || k)}</dt><dd>${v}</dd></div>`).join('')}</dl>
${links.length ? `<p class="links">${links.join(' · ')}</p>` : ''}
<div class="kpis">${kpi(T.files, num(ex.stats?.files))}${kpi(T.additions, `+${num(ex.stats?.additions)}`, 'pos')}${kpi(T.deletions, `−${num(ex.stats?.deletions)}`, 'neg')}${kpi(T.modules, num(ex.modules?.length))}${kpi(T.commits, num(ex.commits?.length))}${kpi(T.systems, num(sysCount))}</div>
</header>`);

  /* ---------- nav ---------- */
  const navItems = [['rvd', T.requestedVsDelivered], ['map', T.changeMap], ['arch', T.architecture], ['systems', T.systemsTouched], ['flows', T.flows]];
  if (context) navItems.push(['timeline', T.timeline]);
  navItems.push(['risks', T.risksTests], ['files', T.fileList]);
  sections.push(`<nav class="toc">${navItems.map(([id, l]) => `<a href="#${id}">${esc(l)}</a>`).join('')}</nav>`);

  /* ---------- requested vs delivered ---------- */
  const req = [];
  if (job?.card) req.push(`<div class="block"><h4>${esc(T.card)} ${badge('factory')}</h4>${typeof job.card === 'string' ? `<p>${esc(job.card)}</p>` : `<pre class="kv">${esc(JSON.stringify(job.card, null, 2))}</pre>`}</div>`);
  if (context?.intake) req.push(`<details class="block" open><summary>${esc(T.intake)} ${badge('factory')}</summary><div class="md">${markdown(context.intake)}</div></details>`);
  if (context?.spec) req.push(`<details class="block"><summary>${esc(T.spec)} ${badge('factory')}</summary><div class="md">${markdown(context.spec)}</div></details>`);
  if (pr?.description) req.push(`<details class="block"${req.length ? '' : ' open'}><summary>${esc(T.prDescription)} ${badge('provider')}</summary><div class="md">${markdown(pr.description)}</div></details>`);
  if (narrative?.summary?.requested) req.push(`<div class="block inferred"><h4>${esc(T.requested)} ${badge('inferred')}</h4><p>${esc(narrative.summary.requested)}</p></div>`);
  if (!req.length) req.push(`<p class="empty">${esc(T.nothingRequested)}</p>`);

  const facts = factsSentence(ex, T);
  const del = [`<div class="block"><h4>${esc(T.factsSummary)} ${badge('extracted')}</h4><p>${facts}</p></div>`];
  if (narrative?.summary?.delivered) del.push(`<div class="block inferred"><h4>${esc(T.delivered)} ${badge('inferred')}</h4><p>${esc(narrative.summary.delivered)}</p></div>`);
  if (narrative?.summary?.gaps?.length) del.push(`<div class="block inferred warn"><h4>${esc(T.gaps)} ${badge('inferred')}</h4><ul>${narrative.summary.gaps.map((g) => `<li>${esc(g)}</li>`).join('')}</ul></div>`);
  if (narrative?.highlights?.length) del.push(`<div class="block inferred"><h4>${esc(T.highlights)} ${badge('inferred')}</h4><ul class="hl">${narrative.highlights.map((h) => `<li><strong>${esc(h.title)}</strong>${h.detail ? ` — ${esc(h.detail)}` : ''}${fileRefs(h.files)}</li>`).join('')}</ul></div>`);
  if (!narrative) del.push(`<p class="empty">${esc(T.noNarrative)}</p>`);
  sections.push(`<section id="rvd"><h2>${esc(T.requestedVsDelivered)}</h2><div class="two"><div class="col"><h3>${esc(T.requested)}</h3>${req.join('')}</div><div class="col"><h3>${esc(T.delivered)}</h3>${del.join('')}</div></div></section>`);

  /* ---------- change map ---------- */
  sections.push(`<section id="map"><h2>${esc(T.changeMap)} ${badge('extracted')}</h2><p class="hint">${esc(T.changeMapHint)}</p>
<div class="legend">${['added', 'modified', 'renamed', 'deleted'].map((s) => `<span class="lg lg-${s}"></span>${esc(T[s] || s)}`).join(' ')}</div>
<div class="treemap">${treemapHtml(ex)}</div>
${stackTable([T.modules, T.files, '+/−', '', T.systems], (ex.modules || []).map((m) => `<tr><td><code>${esc(m.name)}</code></td><td>${m.files}</td><td class="nowrap"><span class="pos">+${num(m.additions)}</span> <span class="neg">−${num(m.deletions)}</span></td><td class="barcol">${bar(m.additions, m.deletions, maxChurn(ex.modules))}</td><td>${m.systems.map((s) => `<span class="chip">${esc(s)}</span>`).join(' ')}</td></tr>`), { cls: 'mods', headClass: ['', '', '', 'barcol', ''] })}</section>`);

  /* ---------- architecture ---------- */
  const denseCard = (grouped, full, hint = '') => `${diagramCard(grouped, `${hint ? `${hint} ` : ''}${T.fmt('denseGrouped', { n: full.arrows.length })}`)}<details class="full-graph"><summary>${esc(T.fmt('showFullGraph', { n: full.arrows.length }))}</summary>${diagramCard(full, hint)}</details>`;
  const archHtml = archGrouped ? denseCard(archGrouped, arch, T.architectureHint) : diagramCard(arch, T.architectureHint);
  const fgHtml = !fg ? `<p class="empty">${esc(T.noGraph)}</p>` : fgGrouped ? denseCard(fgGrouped, fg) : diagramCard(fg);
  sections.push(`<section id="arch"><h2>${esc(T.architecture)}</h2>${archHtml}${fgHtml}</section>`);

  /* ---------- systems ---------- */
  sections.push(`<section id="systems"><h2>${esc(T.systemsTouched)} ${badge('extracted')}</h2>${systemsHtml(ex, T)}</section>`);

  /* ---------- flows ---------- */
  const flowHtml = [];
  (narrative?.flows || []).forEach((f, i) => {
    flowHtml.push(`${f.description ? `<p class="flowdesc">${esc(f.description)}${fileRefs(f.files)}</p>` : ''}${diagramCard(seqs[i])}`);
  });
  (narrative?.flowcharts || []).forEach((f, i) => {
    flowHtml.push(`${f.description ? `<p class="flowdesc">${esc(f.description)}${fileRefs(f.files)}</p>` : ''}${diagramCard(fcs[i])}`);
  });
  sections.push(`<section id="flows"><h2>${esc(T.flows)} ${badge('inferred')}</h2>${flowHtml.join('') || `<p class="empty">${esc(T.noNarrative)}</p>`}</section>`);

  /* ---------- factory timeline ---------- */
  if (context) {
    const rounds = context.rounds.map((r) => `<details class="round"><summary><strong>${esc(T.fmt('roundN', { n: r.n }))}</strong> <span class="gate gate-${esc(r.gateResult)}">${esc(T.gate)}: ${esc(T.result[r.gateResult] || r.gateResult)}</span> ${r.reviews.map((v) => `<span class="verdict v-${esc(v.verdict)}">${esc(v.name)}: ${esc(v.verdict)}</span>`).join(' ')}</summary>
${r.build ? `<h4>${esc(T.build)}</h4><div class="md">${markdown(r.build)}</div>` : ''}
${r.gate !== null ? `<h4>${esc(T.gate)}</h4><pre class="log">${esc(r.gate.slice(0, 20000))}</pre>` : ''}
${r.reviews.map((v) => `<h4>${esc(v.name)} <span class="verdict v-${esc(v.verdict)}">${esc(v.verdict)}</span></h4><div class="md">${markdown(v.text || '')}</div>`).join('')}
</details>`).join('');
    const jobMeta = job ? `<dl class="meta small">${['id', 'type', 'status', 'base', 'head', 'rounds'].filter((k) => job[k] !== undefined).map((k) => `<div><dt>${esc(T.jobField[k] || k)}</dt><dd><code>${esc(typeof job[k] === 'object' ? JSON.stringify(job[k]) : job[k])}</code></dd></div>`).join('')}</dl>` : '';
    sections.push(`<section id="timeline"><h2>${esc(T.timeline)} ${badge('factory')}</h2>${jobMeta}${tl ? diagramCard(tl) : ''}${rounds}${context.decision ? `<div class="block"><h4>${esc(T.decision)}</h4><div class="md">${markdown(context.decision)}</div></div>` : ''}</section>`);
  }

  /* ---------- risks & tests ---------- */
  const testFiles = (ex.files || []).filter((f) => f.role === 'test');
  const risks = narrative?.risks?.length
    ? `<ul class="risks">${[...narrative.risks].sort((a, b) => sevRank(b.severity) - sevRank(a.severity)).map((r) => `<li class="risk sev-${esc(r.severity)}"><span class="sev">${esc(T.severity[r.severity] || r.severity)}</span><div><strong>${esc(r.title)}</strong>${r.detail ? `<p>${esc(r.detail)}</p>` : ''}${r.mitigation ? `<p class="muted">↳ ${esc(r.mitigation)}</p>` : ''}${fileRefs(r.files)}</div></li>`).join('')}</ul>`
    : `<p class="empty">${esc(T.noRisks)}</p>`;
  const ev = narrative?.tests?.evidence || [];
  const tests = `${narrative?.tests?.summary ? `<p>${esc(narrative.tests.summary)}</p>` : ''}${ev.length ? stackTable([T.status, T.kind, T.details], ev.map((e) => `<tr><td><span class="res res-${esc(e.result)}">${esc(T.result[e.result] || e.result)}</span></td><td>${esc(e.kind)}</td><td>${esc(e.description)}${e.command ? `<br><code>${esc(e.command)}</code>` : ''}${fileRefs(e.files)}</td></tr>`)) : `<p class="empty">${esc(T.noTests)}</p>`}${narrative?.tests?.notTested?.length ? `<h4>${esc(T.notTested)}</h4><ul>${narrative.tests.notTested.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
  sections.push(`<section id="risks"><h2>${esc(T.risksTests)}</h2><div class="two"><div class="col"><h3>${esc(T.risks)} ${badge('inferred')}</h3>${risks}</div><div class="col"><h3>${esc(T.tests)} ${badge('inferred')}</h3>${tests}
<p class="facts">${badge('extracted')} ${esc(T.plural('nTestFiles', testFiles.length))}${testFiles.length ? `: ${testFiles.slice(0, 12).map((f) => `<code>${esc(f.path)}</code>`).join(', ')}${testFiles.length > 12 ? '…' : ''}` : ''}</p>
${pr?.ci ? `<p class="facts">${badge('provider')} CI: <span class="ci ci-${esc(pr.ci.overall)}">${esc(pr.ci.overall)}</span></p>` : ''}</div></div></section>`);

  /* ---------- files ---------- */
  const maxF = Math.max(1, ...(ex.files || []).map((f) => f.additions + f.deletions));
  const fileRows = (ex.files || []).map((f) => {
    const d = ex.diffs?.[f.path];
    let diff = '';
    if (f.binary) diff = `<div class="fnote muted">${esc(T.binary)}</div>`;
    else if (d?.omitted) diff = `<div class="fnote muted">${esc(T.diffOmitted)}</div>`;
    else if (d?.hunks?.length) diff = `<details class="diff"><summary>${esc(T.showDiff)}</summary>${diffHtml(d)}${d.truncated ? `<p class="muted">${esc(T.diffTruncated)}</p>` : ''}</details>`;
    return `<li class="frow" data-path="${esc(f.path.toLowerCase())}"><div class="fhead"><span class="st st-${esc(f.status)}" title="${esc(f.status)}">${esc(f.status[0].toUpperCase())}</span><code class="fpath">${f.oldPath ? `${esc(f.oldPath)} → ` : ''}${esc(f.path)}</code><span class="fstat"><span class="pos">+${f.additions}</span> <span class="neg">−${f.deletions}</span></span>${bar(f.additions, f.deletions, maxF)}</div>${f.systems.length ? `<div class="fsys">${f.systems.map((s) => `<span class="chip">${esc(s)}</span>`).join(' ')}</div>` : ''}${diff}</li>`;
  }).join('');
  sections.push(`<section id="files"><h2>${esc(T.fileList)} ${badge('extracted')}</h2><input type="search" class="ffilter" placeholder="${esc(T.filter)}" aria-label="${esc(T.filter)}"><ul class="flist">${fileRows}</ul></section>`);

  /* ---------- footer ---------- */
  const allWarnings = [...warnings];
  sections.push(`<footer><div class="legend2">${badge('extracted')} ${esc(T.legendExtracted)}<br>${badge('inferred')} ${esc(T.legendInferred)}<br>${badge('provider')} ${esc(T.legendProvider)}<br>${badge('factory')} ${esc(T.legendFactory)}</div>
${allWarnings.length ? `<details class="warnings"><summary>${esc(T.warnings)} (${allWarnings.length})</summary><ul>${allWarnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}
${narrative?.agent ? `<p class="muted">${esc(T.narrative)}: ${esc(narrative.agent.name)}${narrative.agent.model ? ` (${esc(narrative.agent.model)})` : ''}${narrative.generatedAt ? ` · <time datetime="${esc(narrative.generatedAt)}">${esc(T.date(narrative.generatedAt))}</time>` : ''}</p>` : ''}
<p class="muted">${esc(T.generatedBy)} ${esc(ex.tool?.version || '')}</p></footer>`);

  const html = `<!doctype html>
<html lang="${esc(T.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="generator" content="delivery-lens ${esc(ex.tool?.version || '')}">
<title>${esc(title)} · ${esc(T.reportTitle)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${sections.join('\n')}
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;
  return { html, diagrams };
}

/**
 * A data table that becomes a stack of labelled rows on phones (see `table.stack`
 * in assets.js): every <td> gets data-label from its column header, so nothing is
 * squeezed into one-character columns at 390 px.
 */
export function stackTable(head, rows, { cls = '', headClass = [] } = {}) {
  const labelled = rows.map((row) => {
    let col = 0;
    return row.replace(/<td(\s[^>]*)?>/g, (m, attrs = '') => {
      const label = head[col] ?? '';
      const span = Number((attrs.match(/colspan="(\d+)"/) || [])[1] || 1);
      col += span;
      return `<td${attrs} data-label="${esc(label)}">`;
    });
  });
  const ths = head.map((h, i) => `<th${headClass[i] ? ` class="${headClass[i]}"` : ''}>${esc(h)}</th>`).join('');
  return `<div class="scroll"><table class="stack${cls ? ` ${cls}` : ''}"><thead><tr>${ths}</tr></thead><tbody>${labelled.join('')}</tbody></table></div>`;
}

function sevRank(s) { return { high: 3, medium: 2, low: 1 }[s] || 0; }

function fileRefs(files) {
  if (!files?.length) return '';
  return `<span class="refs">${files.map((f) => `<code>${esc(f)}</code>`).join(' ')}</span>`;
}

function maxChurn(mods) { return Math.max(1, ...(mods || []).map((m) => m.additions + m.deletions)); }

function bar(a, d, max) {
  const total = a + d;
  const w = Math.max(total ? 3 : 0, Math.round((total / max) * 100));
  const aw = total ? Math.round((a / total) * w) : 0;
  return `<span class="bar" aria-hidden="true"><span class="ba" style="width:${aw}%"></span><span class="bd" style="width:${w - aw}%"></span></span>`;
}

function factsSentence(ex, T) {
  const s = ex.systems || {};
  const num = T.num;
  const parts = [];
  parts.push(`<strong>${esc(T.plural('nFiles', ex.stats?.files || 0))}</strong> · <strong>${esc(T.plural('nModules', ex.modules?.length || 0))}</strong> · <span class="pos">+${num(ex.stats?.additions)}</span> <span class="neg">−${num(ex.stats?.deletions)}</span>`);
  const bs = ex.stats?.byStatus || {};
  parts.push(Object.entries(bs).map(([k, v]) => `${num(v)} ${esc(T[k] || k)}`).join(', '));
  const depN = (s.dependencies || []).reduce((n, d) => n + d.added.length + d.removed.length + d.changed.length, 0);
  const bits = [];
  if (depN) bits.push(`${esc(T.plural('nDeps', depN))} (${(s.dependencies || []).filter((d) => !d.lockfile).map((d) => esc(d.manifest)).join(', ')})`);
  if (s.api?.length) bits.push(esc(T.plural('nRoutes', s.api.length)));
  if (s.database?.length) bits.push(esc(T.plural('nDb', s.database.length)));
  if (s.infra?.length) bits.push(esc(T.plural('nInfra', s.infra.length)));
  if (s.config?.length) bits.push(esc(T.plural('nConfig', s.config.length)));
  if (bits.length) parts.push(bits.join(' · '));
  if (ex.commits?.length) parts.push(`${esc(T.plural('nCommits', ex.commits.length))}: ${ex.commits.slice(0, 5).map((c) => `<code>${esc(c.sha)}</code> ${esc(c.subject)}`).join('; ')}${ex.commits.length > 5 ? '…' : ''}`);
  return parts.filter(Boolean).join('<br>');
}

function systemsHtml(ex, T) {
  const s = ex.systems || {};
  const out = [];
  const table = (head, rows) => stackTable(head, rows);
  const deps = s.dependencies || [];
  if (deps.length) {
    const rows = [];
    for (const d of deps) {
      if (d.lockfile) { rows.push(`<tr><td><code>${esc(d.file)}</code></td><td>lockfile</td><td colspan="3" class="muted">${esc(d.change)}</td></tr>`); continue; }
      for (const x of d.added) rows.push(`<tr><td><code>${esc(d.file)}</code></td><td><span class="tag tag-add">${esc(T.added)}</span></td><td><code>${esc(x.name)}</code> <span class="muted">${esc(x.scope)}</span></td><td></td><td><code>${esc(x.version)}</code></td></tr>`);
      for (const x of d.changed) rows.push(`<tr><td><code>${esc(d.file)}</code></td><td><span class="tag tag-mod">${esc(T.bumped)}</span> <span class="muted">${esc(x.kind)}</span></td><td><code>${esc(x.name)}</code> <span class="muted">${esc(x.scope)}</span></td><td><code>${esc(x.from)}</code></td><td><code>${esc(x.to)}</code></td></tr>`);
      for (const x of d.removed) rows.push(`<tr><td><code>${esc(d.file)}</code></td><td><span class="tag tag-del">${esc(T.removed)}</span></td><td><code>${esc(x.name)}</code> <span class="muted">${esc(x.scope)}</span></td><td><code>${esc(x.version)}</code></td><td></td></tr>`);
      if (!d.added.length && !d.changed.length && !d.removed.length) rows.push(`<tr><td><code>${esc(d.file)}</code></td><td colspan="4" class="muted">${esc(d.change)} · ${esc(d.ecosystem)} (${esc(T.noDepChange)})</td></tr>`);
    }
    out.push(`<h3>${esc(T.dependencies)}</h3>${table([T.file, T.change, T.name, T.from, T.to], rows)}`);
  }
  if (s.api?.length) {
    out.push(`<h3>${esc(T.api)}</h3>${table([T.change, T.method, T.path, T.framework, T.file], s.api.map((r) => `<tr><td><span class="tag tag-${r.change === 'added' ? 'add' : r.change === 'removed' ? 'del' : 'mod'}">${esc(T[r.change] || r.change)}</span></td><td><span class="method m-${esc(r.method.toLowerCase())}">${esc(r.method)}</span></td><td><code>${esc(r.path)}</code></td><td class="muted">${esc(r.framework)}</td><td><code>${esc(r.file)}${r.line ? `:${r.line}` : ''}</code></td></tr>`))}`);
  }
  if (s.database?.length) {
    out.push(`<h3>${esc(T.database)}</h3>${table([T.file, T.kind, T.change, T.operations], s.database.map((d) => `<tr><td><code>${esc(d.file)}</code></td><td>${esc(d.kind)}${d.orm ? ` <span class="muted">${esc(d.orm)}</span>` : ''}</td><td>${esc(T[d.change] || d.change)}</td><td>${d.operations.length ? `<ul class="ops">${d.operations.slice(0, 30).map((o) => `<li><span class="op">${esc(o.op)}</span> <code>${esc(o.target)}</code>${o.detail ? ` <span class="muted">${esc(o.detail)}</span>` : ''}</li>`).join('')}</ul>` : '<span class="muted">—</span>'}</td></tr>`))}`);
  }
  if (s.infra?.length) {
    out.push(`<h3>${esc(T.infra)}</h3>${table([T.file, T.kind, T.change, `+ / −`, T.items], s.infra.map((d) => `<tr><td><code>${esc(d.file)}</code></td><td>${esc(d.kind)}${d.provider ? ` <span class="chip">${esc(d.provider)}</span>` : ''}</td><td>${esc(T[d.change] || d.change)}</td><td>${(d.added || []).map((x) => `<span class="tag tag-add">+ ${esc(x)}</span>`).join(' ')} ${(d.removed || []).map((x) => `<span class="tag tag-del">− ${esc(x)}</span>`).join(' ')}</td><td class="muted">${esc((d.items || []).slice(0, 12).join(', '))}</td></tr>`))}`);
  }
  if (s.config?.length) {
    out.push(`<h3>${esc(T.config)}</h3>${table([T.file, T.kind, T.change, T.keys], s.config.map((d) => `<tr><td><code>${esc(d.file)}</code></td><td>${esc(d.kind)}</td><td>${esc(T[d.change] || d.change)}</td><td>${d.keysAdded.map((x) => `<span class="tag tag-add">+ ${esc(x)}</span>`).join(' ')} ${d.keysRemoved.map((x) => `<span class="tag tag-del">− ${esc(x)}</span>`).join(' ')}</td></tr>`))}`);
  }
  return out.join('') || `<p class="empty">${esc(T.noSystems)}</p>`;
}

function diffHtml(d) {
  const rows = [];
  for (const h of d.hunks) {
    rows.push(`<tr class="hh"><td colspan="3">${esc(h.header)}</td></tr>`);
    for (const [t, o, n, text] of h.lines) {
      const cls = t === '+' ? 'la' : t === '-' ? 'ld' : 'lc';
      rows.push(`<tr class="${cls}"><td class="ln">${o ?? ''}</td><td class="ln">${n ?? ''}</td><td class="lt">${esc(t === ' ' ? ' ' : t)}${esc(text)}</td></tr>`);
    }
  }
  return `<div class="scroll"><table class="dtable">${rows.join('')}</table></div>`;
}

/**
 * Two-level treemap in plain HTML/CSS (flex): modules are columns whose width is
 * proportional to churn, files are stacked inside. Reflows on narrow screens.
 */
export function treemapHtml(ex) {
  const files = (ex.files || []).map((f) => ({ ...f, weight: Math.max(1, f.additions + f.deletions) }));
  if (!files.length) return '';
  const focus = focusedGrouping(ex);
  const groupOf = (f) => (focus ? focus.keyOf(f.path) : f.module);
  const byMod = new Map();
  for (const f of files) { const g = groupOf(f); if (!byMod.has(g)) byMod.set(g, []); byMod.get(g).push(f); }
  const mods = [...byMod.entries()].map(([name, fs]) => ({ name, fs: fs.sort((a, b) => b.weight - a.weight || a.path.localeCompare(b.path)), w: fs.reduce((s, f) => s + Math.sqrt(f.weight), 0) }))
    .sort((a, b) => b.w - a.w || a.name.localeCompare(b.name));
  const MAX_FILES = 14;
  const total = mods.reduce((s, m) => s + m.w, 0);
  const tallest = Math.max(...mods.map((m) => Math.min(m.fs.length, 15)));
  const height = Math.max(220, Math.min(560, tallest * 26));
  return mods.map((m) => {
    const shown = m.fs.slice(0, MAX_FILES);
    const rest = m.fs.slice(MAX_FILES);
    const cells = shown.map((f) => `<div class="tm-f st-${esc(f.status)}" style="flex-grow:${Math.sqrt(f.weight).toFixed(2)}" title="${esc(f.path)} (+${f.additions} −${f.deletions}, ${esc(f.status)})"><span>${esc(f.path.split('/').pop())}</span></div>`);
    if (rest.length) cells.push(`<div class="tm-f tm-more" style="flex-grow:${rest.reduce((s, f) => s + Math.sqrt(f.weight), 0).toFixed(2)}" title="${esc(rest.map((f) => f.path).join('\n'))}"><span>+${rest.length}</span></div>`);
    const pct = Math.max(1, (m.w / total) * 100);
    return `<div class="tm-mod" style="flex-basis:calc(${pct.toFixed(2)}% - 4px);min-height:${height}px"><div class="tm-ml" title="${esc(m.name)}">${esc(m.name)}</div><div class="tm-files">${cells.join('')}</div></div>`;
  }).join('');
}
