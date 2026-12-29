// Provider detection from a git remote URL. Pure functions, no I/O.

/** Remove credentials from a remote URL so it is safe to store or print. */
export function sanitizeRemote(url) {
  if (!url) return null;
  return url.replace(/^(\w[\w+.-]*:\/\/)[^@/]+@/, '$1');
}

/**
 * Parse a remote URL into { host, path } for https, ssh (scp-like) and ssh:// forms.
 * @returns {{ host: string, path: string } | null}
 */
export function parseRemote(url) {
  if (!url) return null;
  let m = url.match(/^[\w+.-]+:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/);
  if (m) return { host: m[1].toLowerCase(), path: m[2] };
  m = url.match(/^(?:[^@]+@)?([^:/]+):(.+?)(?:\.git)?\/?$/);
  if (m) return { host: m[1].toLowerCase(), path: m[2].replace(/^\//, '') };
  return null;
}

/**
 * @param {string|null} url
 * @param {string} [override] provider name forced by --provider
 * @returns {{ provider: string, host: string|null, owner: string|null, repo: string|null, project?: string|null, org?: string|null }}
 */
export function detectProvider(url, override) {
  const r = parseRemote(url);
  const host = r?.host || null;
  const parts = r?.path.split('/').filter(Boolean) || [];
  let provider = 'unknown';
  if (host) {
    if (host === 'github.com' || host.endsWith('.ghe.com') || /^github\./.test(host)) provider = 'github';
    else if (host === 'gitlab.com' || /(^|\.)gitlab\./.test(host)) provider = 'gitlab';
    else if (host === 'dev.azure.com' || host === 'ssh.dev.azure.com' || host.endsWith('.visualstudio.com')) provider = 'azure';
    else if (host === 'bitbucket.org' || /(^|\.)bitbucket\./.test(host)) provider = 'bitbucket';
    else if (host === 'codeberg.org' || /(^|\.)(gitea|forgejo)\./.test(host) || host.includes('gitea') || host.includes('forgejo')) provider = 'gitea';
  }
  if (override && override !== 'auto') provider = override;

  const info = { provider, host, owner: null, repo: null };
  if (provider === 'azure' && host) {
    // https://dev.azure.com/{org}/{project}/_git/{repo}
    // git@ssh.dev.azure.com:v3/{org}/{project}/{repo}
    // https://{org}.visualstudio.com/{project}/_git/{repo}
    let org = null; let project = null; let repo = null;
    if (host.endsWith('.visualstudio.com')) {
      org = host.split('.')[0];
      const gi = parts.indexOf('_git');
      project = gi > 0 ? parts[gi - 1] : parts[0] || null;
      repo = gi >= 0 ? parts[gi + 1] : parts[parts.length - 1] || null;
      if (parts[0] === 'DefaultCollection') project = parts[1] === '_git' ? null : project;
    } else if (parts[0] === 'v3') {
      [, org, project, repo] = parts;
    } else {
      const gi = parts.indexOf('_git');
      org = parts[0] || null;
      project = gi > 1 ? parts[gi - 1] : null;
      repo = gi >= 0 ? parts[gi + 1] : null;
    }
    return { ...info, owner: org, org, project: project ? decodeURIComponent(project) : null, repo: repo ? decodeURIComponent(repo) : null };
  }
  if (parts.length >= 2) {
    info.repo = parts[parts.length - 1];
    info.owner = parts.slice(0, -1).join('/'); // gitlab subgroups
  }
  return info;
}

/** Web URL for a commit/compare, used for links in the report (no network). */
export function webLinks(info, base, head) {
  const { provider, host, owner, repo } = info;
  if (!host || !repo) return {};
  const h = host === 'ssh.dev.azure.com' ? 'dev.azure.com' : host;
  switch (provider) {
    case 'github': return { repo: `https://${h}/${owner}/${repo}`, compare: `https://${h}/${owner}/${repo}/compare/${base}...${head}` };
    case 'gitlab': return { repo: `https://${h}/${owner}/${repo}`, compare: `https://${h}/${owner}/${repo}/-/compare/${base}...${head}` };
    case 'bitbucket': return { repo: `https://${h}/${owner}/${repo}`, compare: `https://${h}/${owner}/${repo}/branches/compare/${head}%0D${base}` };
    case 'gitea': return { repo: `https://${h}/${owner}/${repo}`, compare: `https://${h}/${owner}/${repo}/compare/${base}...${head}` };
    case 'azure': {
      const r = `https://dev.azure.com/${info.org}/${encodeURIComponent(info.project || '')}/_git/${encodeURIComponent(repo)}`;
      return { repo: r, compare: `${r}/branchCompare?baseVersion=GC${base}&targetVersion=GC${head}` };
    }
    default: return {};
  }
}

/** Work-item references in free text (branch names, titles, descriptions). */
export function workItemRefs(text) {
  if (!text) return [];
  const out = new Set();
  for (const m of text.matchAll(/\bAB#(\d+)\b/g)) out.add(`AB#${m[1]}`);
  for (const m of text.matchAll(/\b([A-Z][A-Z0-9]{1,9}-\d+)\b/g)) out.add(m[1]);
  for (const m of text.matchAll(/(?:^|[\s(/])#(\d+)\b/g)) out.add(`#${m[1]}`);
  for (const m of text.matchAll(/(?:^|\/)(?:feature|fix|bugfix|hotfix|chore)\/(\d{2,})(?:[-_]|$)/g)) out.add(`#${m[1]}`);
  return [...out];
}
