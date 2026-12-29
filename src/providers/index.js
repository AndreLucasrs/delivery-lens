// Optional PR/MR metadata from provider CLIs (gh, glab, az, tea) or Bitbucket REST.
// Everything here degrades gracefully: on any failure it returns { available: false }.
// Tokens are never read into the output, printed or logged; CLI stderr is discarded.
import { execFileSync } from 'node:child_process';
import { workItemRefs } from './detect.js';

/** @typedef {(cmd: string, args: string[], cwd: string) => string|null} Exec */

/** @type {Exec} */
export const defaultExec = (cmd, args, cwd) => {
  try {
    return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000, maxBuffer: 16 * 1024 * 1024 });
  } catch {
    return null;
  }
};

const json = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

function summarizeChecks(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const counts = {};
  for (const c of list) {
    const raw = String(c.conclusion || c.state || c.status || 'unknown').toLowerCase();
    const s = /success|pass|approved|completed_success/.test(raw) ? 'success'
      : /fail|error|rejected|cancel|timed_out/.test(raw) ? 'failure'
        : /pending|queued|running|in_progress|waiting|created/.test(raw) ? 'pending' : raw;
    counts[s] = (counts[s] || 0) + 1;
  }
  const overall = counts.failure ? 'failure' : counts.pending ? 'pending' : counts.success ? 'success' : 'unknown';
  return { overall, counts };
}

/** Map raw CLI/REST payloads into the common shape. Exported for tests. */
export const mappers = {
  github(pr) {
    if (!pr || !pr.number) return null;
    const wi = (pr.closingIssuesReferences || []).map((i) => ({ id: `#${i.number}`, title: i.title || null, url: i.url || null }));
    return {
      kind: 'pull-request', number: pr.number, title: pr.title, description: pr.body || '', author: pr.author?.login || pr.author?.name || null,
      url: pr.url || null, state: pr.state?.toLowerCase() || null, sourceBranch: pr.headRefName, targetBranch: pr.baseRefName,
      workItems: wi, ci: summarizeChecks(pr.statusCheckRollup),
    };
  },
  gitlab(mr) {
    if (!mr || !mr.iid) return null;
    const pipe = mr.head_pipeline || mr.pipeline;
    return {
      kind: 'merge-request', number: mr.iid, title: mr.title, description: mr.description || '', author: mr.author?.username || mr.author?.name || null,
      url: mr.web_url || null, state: mr.state || null, sourceBranch: mr.source_branch, targetBranch: mr.target_branch,
      workItems: [], ci: pipe ? { overall: summarizeChecks([{ status: pipe.status }]).overall, counts: { [pipe.status]: 1 } } : null,
    };
  },
  azure(pr, workItems, policies) {
    if (!pr || !pr.pullRequestId) return null;
    const web = pr.repository?.webUrl ? `${pr.repository.webUrl}/pullrequest/${pr.pullRequestId}` : null;
    return {
      kind: 'pull-request', number: pr.pullRequestId, title: pr.title, description: pr.description || '', author: pr.createdBy?.displayName || pr.createdBy?.uniqueName || null,
      url: web, state: pr.status || null, sourceBranch: pr.sourceRefName?.replace(/^refs\/heads\//, ''), targetBranch: pr.targetRefName?.replace(/^refs\/heads\//, ''),
      workItems: (workItems || []).map((w) => ({ id: `AB#${w.id}`, title: w.fields?.['System.Title'] || null, url: null })),
      ci: summarizeChecks((policies || []).map((p) => ({ status: p.status }))),
    };
  },
  gitea(pr) {
    if (!pr) return null;
    const number = pr.index ?? pr.number;
    if (!number) return null;
    return {
      kind: 'pull-request', number: Number(number), title: pr.title, description: pr.body || '', author: pr.author?.login || pr.poster?.login || (typeof pr.author === 'string' ? pr.author : null),
      url: pr.url || pr.html_url || null, state: pr.state || null, sourceBranch: pr.head?.ref || pr.head || null, targetBranch: pr.base?.ref || pr.base || null,
      workItems: [], ci: null,
    };
  },
  bitbucket(pr, statuses) {
    if (!pr || !pr.id) return null;
    return {
      kind: 'pull-request', number: pr.id, title: pr.title, description: pr.description || pr.summary?.raw || '', author: pr.author?.display_name || pr.author?.nickname || null,
      url: pr.links?.html?.href || null, state: pr.state?.toLowerCase() || null, sourceBranch: pr.source?.branch?.name, targetBranch: pr.destination?.branch?.name,
      workItems: [], ci: summarizeChecks((statuses || []).map((s) => ({ state: s.state }))),
    };
  },
};

/**
 * @param {{ provider: string, owner?: string|null, repo?: string|null }} info
 * @param {{ repo: string, branch: string|null, exec?: Exec, env?: Record<string,string|undefined>, fetchImpl?: typeof fetch }} ctx
 * @returns {Promise<{ available: boolean, provider: string, via?: string, reason?: string, pr?: object }>}
 */
export async function fetchMetadata(info, ctx) {
  const exec = ctx.exec || defaultExec;
  const env = ctx.env || process.env;
  const out = { available: false, provider: info.provider };
  if (!ctx.branch) return { ...out, reason: 'no-branch' };
  try {
    let pr = null;
    let via = null;
    switch (info.provider) {
      case 'github': {
        if (exec('gh', ['--version'], ctx.repo) === null) return { ...out, reason: 'cli-missing' };
        const fields = 'number,title,body,author,url,state,headRefName,baseRefName,statusCheckRollup';
        const raw = exec('gh', ['pr', 'view', ctx.branch, '--json', `${fields},closingIssuesReferences`], ctx.repo)
          ?? exec('gh', ['pr', 'view', ctx.branch, '--json', fields], ctx.repo);
        pr = mappers.github(json(raw)); via = 'gh';
        break;
      }
      case 'gitlab': {
        if (exec('glab', ['--version'], ctx.repo) === null) return { ...out, reason: 'cli-missing' };
        pr = mappers.gitlab(json(exec('glab', ['mr', 'view', ctx.branch, '--output', 'json'], ctx.repo))); via = 'glab';
        break;
      }
      case 'azure': {
        if (exec('az', ['--version'], ctx.repo) === null) return { ...out, reason: 'cli-missing' };
        const list = json(exec('az', ['repos', 'pr', 'list', '--source-branch', ctx.branch, '--status', 'all', '--top', '1', '--detect', 'true', '-o', 'json'], ctx.repo));
        const raw = Array.isArray(list) ? list[0] : null;
        if (raw) {
          const wis = json(exec('az', ['repos', 'pr', 'work-item', 'list', '--id', String(raw.pullRequestId), '--detect', 'true', '-o', 'json'], ctx.repo));
          const pol = json(exec('az', ['repos', 'pr', 'policy', 'list', '--id', String(raw.pullRequestId), '--detect', 'true', '-o', 'json'], ctx.repo));
          pr = mappers.azure(raw, wis, pol);
        }
        via = 'az';
        break;
      }
      case 'gitea': {
        if (exec('tea', ['--version'], ctx.repo) === null) return { ...out, reason: 'cli-missing' };
        const list = json(exec('tea', ['pulls', 'list', '--state', 'all', '--output', 'json'], ctx.repo));
        const raw = Array.isArray(list) ? list.find((p) => (p.head?.ref || p.head) === ctx.branch) : null;
        pr = mappers.gitea(raw); via = 'tea';
        break;
      }
      case 'bitbucket': {
        const token = env.BITBUCKET_TOKEN;
        const user = env.BITBUCKET_USERNAME;
        const pass = env.BITBUCKET_APP_PASSWORD;
        if (!token && !(user && pass)) return { ...out, reason: 'no-credentials' };
        if (!info.owner || !info.repo) return { ...out, reason: 'unknown-repo' };
        const auth = token ? `Bearer ${token}` : `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
        const f = ctx.fetchImpl || fetch;
        const q = encodeURIComponent(`source.branch.name="${ctx.branch}"`);
        const apiBase = `https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(info.owner)}/${encodeURIComponent(info.repo)}`;
        const res = await f(`${apiBase}/pullrequests?q=${q}&state=OPEN&state=MERGED&state=DECLINED`, { headers: { Authorization: auth, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
        if (!res.ok) return { ...out, reason: res.status === 401 || res.status === 403 ? 'auth' : 'http-error' };
        const raw = (await res.json())?.values?.[0];
        let statuses = [];
        if (raw) {
          const sr = await f(`${apiBase}/pullrequests/${raw.id}/statuses`, { headers: { Authorization: auth, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
          if (sr.ok) statuses = (await sr.json())?.values || [];
        }
        pr = mappers.bitbucket(raw, statuses); via = 'bitbucket-rest';
        break;
      }
      default:
        return { ...out, reason: 'unknown-provider' };
    }
    if (!pr) return { ...out, via, reason: 'not-found' };
    if (!pr.workItems.length) pr.workItems = workItemRefs(`${pr.sourceBranch || ''} ${pr.title || ''}`).map((id) => ({ id, title: null, url: null }));
    return { available: true, provider: info.provider, via, pr };
  } catch {
    return { ...out, reason: 'error' };
  }
}
