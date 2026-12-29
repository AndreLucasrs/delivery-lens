import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

export function tempDir(prefix = 'dl-test-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Synthetic git repo helper. Identity is local to the repo and fake. */
export function makeRepo() {
  const dir = tempDir('dl-repo-');
  const g = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'Fixture Bot');
  g('config', 'user.email', 'fixture@example.invalid');
  g('config', 'commit.gpgsign', 'false');
  const api = {
    dir,
    git: g,
    write(path, content) {
      const p = join(dir, path);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, content);
      return api;
    },
    rm(path) { rmSync(join(dir, path)); return api; },
    mv(from, to) { mkdirSync(dirname(join(dir, to)), { recursive: true }); renameSync(join(dir, from), join(dir, to)); return api; },
    commit(msg) { g('add', '-A'); g('commit', '-q', '-m', msg); return g('rev-parse', 'HEAD'); },
    cleanup() { rmSync(dir, { recursive: true, force: true }); },
  };
  return api;
}

/** Bytes that git will classify as binary. */
export function binaryBytes(seed = 1) {
  const b = Buffer.alloc(256);
  for (let i = 0; i < b.length; i++) b[i] = (i * 7 + seed) % 256;
  b[0] = 0x89; b[1] = 0x50; b[2] = 0x4e; b[3] = 0x47; b[4] = 0;
  return b;
}

export const noExec = () => null;
