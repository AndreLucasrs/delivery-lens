import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectProvider, sanitizeRemote, parseRemote, webLinks, workItemRefs } from '../src/providers/detect.js';
import { fetchMetadata, mappers } from '../src/providers/index.js';

test('provider detection from remote URLs', () => {
  const cases = [
    ['https://github.com/acme/shop.git', 'github', 'acme', 'shop'],
    ['git@github.com:acme/shop.git', 'github', 'acme', 'shop'],
    ['ssh://git@github.com/acme/shop', 'github', 'acme', 'shop'],
    ['https://gitlab.com/group/sub/shop.git', 'gitlab', 'group/sub', 'shop'],
    ['git@gitlab.example.com:team/shop.git', 'gitlab', 'team', 'shop'],
    ['https://bitbucket.org/ws/shop.git', 'bitbucket', 'ws', 'shop'],
    ['git@bitbucket.org:ws/shop.git', 'bitbucket', 'ws', 'shop'],
    ['https://codeberg.org/someone/shop.git', 'gitea', 'someone', 'shop'],
    ['https://gitea.example.com/org/shop.git', 'gitea', 'org', 'shop'],
    ['ssh://git@forgejo.example.com:2222/org/shop.git', 'gitea', 'org', 'shop'],
    ['https://git.example.com/org/shop.git', 'unknown', 'org', 'shop'],
  ];
  for (const [url, provider, owner, repo] of cases) {
    const d = detectProvider(url);
    assert.deepEqual([d.provider, d.owner, d.repo], [provider, owner, repo], url);
  }
});

test('Azure DevOps URL forms', () => {
  const a = detectProvider('https://acme@dev.azure.com/acme/Shop%20Project/_git/shop-api');
  assert.deepEqual([a.provider, a.org, a.project, a.repo], ['azure', 'acme', 'Shop Project', 'shop-api']);
  const b = detectProvider('git@ssh.dev.azure.com:v3/acme/Shop/shop-api');
  assert.deepEqual([b.provider, b.org, b.project, b.repo], ['azure', 'acme', 'Shop', 'shop-api']);
  const c = detectProvider('https://acme.visualstudio.com/Shop/_git/shop-api');
  assert.deepEqual([c.provider, c.org, c.project, c.repo], ['azure', 'acme', 'Shop', 'shop-api']);
  assert.match(webLinks(a, 'aaa', 'bbb').compare, /^https:\/\/dev\.azure\.com\/acme\/Shop%20Project\/_git\/shop-api\/branchCompare/);
});

test('--provider override and missing remote', () => {
  assert.equal(detectProvider('https://git.example.com/o/r.git', 'gitea').provider, 'gitea');
  assert.equal(detectProvider(null).provider, 'unknown');
  assert.equal(parseRemote('not a url'), null);
});

test('credentials are stripped from remotes', () => {
  assert.equal(sanitizeRemote('https://x-access-token:ghp_FAKE123@github.com/a/b.git'), 'https://github.com/a/b.git');
  assert.equal(sanitizeRemote('git@github.com:a/b.git'), 'git@github.com:a/b.git');
});

test('work item references', () => {
  assert.deepEqual(workItemRefs('feature/1234-orders AB#77 fixes #12 and SHOP-9').sort(), ['#12', '#1234', 'AB#77', 'SHOP-9'].sort());
});

test('missing CLI degrades gracefully', async () => {
  const r = await fetchMetadata({ provider: 'github' }, { repo: '.', branch: 'main', exec: () => null });
  assert.deepEqual(r, { available: false, provider: 'github', reason: 'cli-missing' });
  const u = await fetchMetadata({ provider: 'unknown' }, { repo: '.', branch: 'main', exec: () => '' });
  assert.equal(u.reason, 'unknown-provider');
  const nb = await fetchMetadata({ provider: 'github' }, { repo: '.', branch: null, exec: () => '' });
  assert.equal(nb.reason, 'no-branch');
});

test('gh payload is mapped (fake exec)', async () => {
  const calls = [];
  const exec = (cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    if (args[0] === '--version') return 'gh version 2';
    return JSON.stringify({
      number: 7, title: 'Orders API', body: 'Adds orders', author: { login: 'dev1' }, url: 'https://github.com/acme/shop/pull/7', state: 'OPEN',
      headRefName: 'feature/orders', baseRefName: 'main', statusCheckRollup: [{ conclusion: 'SUCCESS' }, { conclusion: 'FAILURE' }],
      closingIssuesReferences: [{ number: 3, title: 'Place orders', url: 'https://github.com/acme/shop/issues/3' }],
    });
  };
  const r = await fetchMetadata({ provider: 'github' }, { repo: '.', branch: 'feature/orders', exec });
  assert.equal(r.available, true);
  assert.equal(r.via, 'gh');
  assert.equal(r.pr.number, 7);
  assert.deepEqual(r.pr.ci, { overall: 'failure', counts: { success: 1, failure: 1 } });
  assert.deepEqual(r.pr.workItems.map((w) => w.id), ['#3']);
  assert.ok(calls.some((c) => c.startsWith('gh pr view feature/orders --json')));
});

test('az payload with work items and policies', async () => {
  const exec = (cmd, args) => {
    if (args[0] === '--version') return 'azure-cli 2';
    if (args.includes('list') && args.includes('--source-branch')) return JSON.stringify([{ pullRequestId: 55, title: 'T', description: 'D', createdBy: { displayName: 'Dev' }, status: 'active', sourceRefName: 'refs/heads/f', targetRefName: 'refs/heads/main', repository: { webUrl: 'https://dev.azure.com/o/p/_git/r' } }]);
    if (args.includes('work-item')) return JSON.stringify([{ id: 900, fields: { 'System.Title': 'Card title' } }]);
    if (args.includes('policy')) return JSON.stringify([{ status: 'approved' }, { status: 'running' }]);
    return null;
  };
  const r = await fetchMetadata({ provider: 'azure' }, { repo: '.', branch: 'f', exec });
  assert.equal(r.pr.url, 'https://dev.azure.com/o/p/_git/r/pullrequest/55');
  assert.deepEqual(r.pr.workItems, [{ id: 'AB#900', title: 'Card title', url: null }]);
  assert.equal(r.pr.ci.overall, 'pending');
  assert.equal(r.pr.sourceBranch, 'f');
});

test('glab and tea payloads are mapped', () => {
  const g = mappers.gitlab({ iid: 4, title: 'MR', description: 'x', author: { username: 'dev' }, web_url: 'https://gitlab.com/a/b/-/merge_requests/4', state: 'opened', source_branch: 's', target_branch: 'main', head_pipeline: { status: 'success' } });
  assert.equal(g.ci.overall, 'success');
  const t = mappers.gitea({ index: 9, title: 'PR', body: '', poster: { login: 'dev' }, html_url: 'https://codeberg.org/a/b/pulls/9', state: 'open', head: { ref: 's' }, base: { ref: 'main' } });
  assert.equal(t.number, 9);
  assert.equal(t.author, 'dev');
});

test('bitbucket REST: no credentials, success, and the token never leaks', async () => {
  const none = await fetchMetadata({ provider: 'bitbucket', owner: 'ws', repo: 'shop' }, { repo: '.', branch: 'f', env: {} });
  assert.equal(none.reason, 'no-credentials');
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, auth: init.headers.Authorization });
    if (url.includes('/statuses')) return { ok: true, json: async () => ({ values: [{ state: 'SUCCESSFUL' }] }) };
    return { ok: true, json: async () => ({ values: [{ id: 12, title: 'BB PR', description: 'd', author: { display_name: 'Dev' }, links: { html: { href: 'https://bitbucket.org/ws/shop/pull-requests/12' } }, state: 'OPEN', source: { branch: { name: 'f' } }, destination: { branch: { name: 'main' } } }] }) };
  };
  const r = await fetchMetadata({ provider: 'bitbucket', owner: 'ws', repo: 'shop' }, { repo: '.', branch: 'f', env: { BITBUCKET_TOKEN: 'FAKE-TOKEN-123' }, fetchImpl });
  assert.equal(r.available, true);
  assert.equal(r.pr.number, 12);
  assert.equal(r.pr.ci.overall, 'success');
  assert.equal(seen[0].auth, 'Bearer FAKE-TOKEN-123');
  assert.ok(!seen[0].url.includes('FAKE-TOKEN'));
  assert.ok(!JSON.stringify(r).includes('FAKE-TOKEN'));
  const denied = await fetchMetadata({ provider: 'bitbucket', owner: 'ws', repo: 'shop' }, { repo: '.', branch: 'f', env: { BITBUCKET_TOKEN: 'FAKE' }, fetchImpl: async () => ({ ok: false, status: 401 }) });
  assert.equal(denied.reason, 'auth');
});
