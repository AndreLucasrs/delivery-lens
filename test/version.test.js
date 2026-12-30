import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VERSION } from '../src/version.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));

test('VERSION matches package.json and every plugin manifest', () => {
  const manifests = ['package.json', 'orca-plugin.json', '.claude-plugin/plugin.json', '.codex-plugin/plugin.json', '.cursor-plugin/plugin.json', 'plugin.json', 'gemini-extension.json'];
  for (const m of manifests) assert.equal(read(m).version, VERSION, m);
  assert.equal(read('.claude-plugin/marketplace.json').plugins[0].version, VERSION, 'marketplace.json');
});
