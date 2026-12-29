import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TABLES, LANGS, resolveLang, localize } from '../src/render/i18n.js';
import { textWidth, truncate } from '../src/render/layout.js';
import { renderReport } from '../src/render/report.js';
import { sceneToExcalidraw } from '../src/render/excalidraw.js';
import { sequenceScene } from '../src/render/diagrams.js';
import { tempDir } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/delivery-lens.js', import.meta.url));

/** Flatten nested tables to dotted keys -> string. */
function flat(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object') Object.assign(out, flat(v, `${prefix}${k}.`));
    else out[`${prefix}${k}`] = v;
  }
  return out;
}
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('all target languages are present', () => {
  assert.deepEqual([...LANGS].sort(), ['de', 'en', 'es', 'fr', 'ja', 'pt', 'zh']);
});

for (const lang of Object.keys(TABLES)) {
  test(`locale ${lang}: same keys as en, no empty values, same placeholders`, () => {
    const en = flat(TABLES.en);
    const t = flat(TABLES[lang]);
    const missing = Object.keys(en).filter((k) => !(k in t));
    const extra = Object.keys(t).filter((k) => !(k in en));
    assert.deepEqual(missing, [], `missing in ${lang}`);
    assert.deepEqual(extra, [], `extra in ${lang}`);
    for (const [k, v] of Object.entries(t)) {
      assert.equal(typeof v, 'string', `${lang}.${k} is a string`);
      assert.ok(v.trim().length > 0, `${lang}.${k} is not empty`);
      assert.deepEqual(placeholders(v), placeholders(en[k]), `${lang}.${k} placeholders`);
    }
  });
}

test('resolveLang: region variants, case, unknown -> en', () => {
  assert.deepEqual(resolveLang('pt-PT'), { lang: 'pt', known: true });
  assert.deepEqual(resolveLang('en-GB'), { lang: 'en', known: true });
  assert.deepEqual(resolveLang('zh-TW'), { lang: 'zh', known: true });
  assert.deepEqual(resolveLang('ZH_cn'), { lang: 'zh', known: true });
  assert.deepEqual(resolveLang('ja'), { lang: 'ja', known: true });
  assert.deepEqual(resolveLang('klingon'), { lang: 'en', known: false });
  assert.equal(resolveLang(undefined).lang, 'pt');
});

test('localize: Intl numbers, plurals and dates follow the locale', () => {
  assert.equal(localize('de').num(12345), '12.345');
  assert.equal(localize('en').num(12345), '12,345');
  assert.equal(localize('en').plural('nFiles', 1), '1 file');
  assert.equal(localize('en').plural('nFiles', 3), '3 files');
  assert.equal(localize('fr').plural('nFiles', 0), '0 fichier');
  assert.equal(localize('zh').plural('nFiles', 2), '2 个文件');
  assert.equal(localize('ja').fmt('roundN', { n: 2 }), 'ラウンド 2');
  assert.match(localize('ja').date('2024-03-05T10:00:00Z'), /2024/);
  assert.equal(localize('en').date('not a date'), 'not a date');
});

test('CJK characters count as ~1em in width estimates and truncate by columns', () => {
  assert.equal(textWidth('中文测试', 10), 40);
  assert.ok(textWidth('中文测试', 10) > textWidth('abcd', 10));
  const t = truncate('这是一个非常非常长的中文标签用于测试截断', 20);
  assert.ok(t.endsWith('…'));
  assert.ok(textWidth(t, 10) <= 200);
  assert.equal(truncate('short', 20), 'short');
});

test('Excalidraw text boxes for CJK labels are ~1em per character', () => {
  const scene = sequenceScene({ id: 's', title: '下单流程', participants: [{ id: 'a', label: '客户端' }, { id: 'b', label: '订单服务' }], steps: [{ from: 'a', to: 'b', message: '创建订单' }] });
  const doc = sceneToExcalidraw(scene);
  const label = doc.elements.find((e) => e.type === 'text' && e.text === '订单服务');
  assert.ok(label, 'label present');
  assert.ok(label.width >= 4 * label.fontSize * 0.95, `width ${label.width} for 4 CJK chars at ${label.fontSize}px`);
  const box = doc.elements.find((e) => e.id === label.containerId);
  assert.ok(box.width >= label.width, 'label fits in its box');
});

const MINI = { schemaVersion: '1', tool: { version: 't' }, repo: { name: 'r' }, range: {}, stats: { files: 1234, additions: 5000, deletions: 2 }, files: [], modules: [], commits: [], systems: {} };

test('report: <html lang> and chrome follow the language; narrative passes through untouched', () => {
  const narrative = { version: '1', summary: { delivered: 'Entregue em português, sem tradução.' } };
  const cases = { pt: 'pt-BR', en: 'en', es: 'es', de: 'de', fr: 'fr', zh: 'zh-CN', ja: 'ja' };
  for (const [lang, tag] of Object.entries(cases)) {
    const { html } = renderReport({ extraction: MINI, narrative, lang });
    assert.ok(html.includes(`<html lang="${tag}">`), `${lang} html lang`);
    assert.ok(html.includes(TABLES[lang].reportTitle), `${lang} title`);
    assert.ok(html.includes('Entregue em português, sem tradução.'), `${lang} narrative as-is`);
  }
  assert.ok(renderReport({ extraction: MINI, lang: 'de' }).html.includes('1.234'));
  assert.ok(renderReport({ extraction: MINI, lang: 'xx' }).html.includes('<html lang="en">'));
});

test('report CSS has CJK fonts and wrapping rules', () => {
  const { html } = renderReport({ extraction: MINI, lang: 'zh' });
  for (const f of ['PingFang SC', 'Hiragino Sans', 'Noto Sans CJK', 'Microsoft YaHei', 'Yu Gothic']) assert.ok(html.includes(f), f);
  assert.match(html, /overflow-wrap:anywhere/);
});

test('CLI: unknown --lang warns on stderr and renders en', () => {
  const d = tempDir('dl-lang-');
  try {
    const ex = join(d, 'extraction.json');
    execFileSync('node', ['-e', `require('fs').writeFileSync(${JSON.stringify(ex)}, JSON.stringify(${JSON.stringify(MINI)}))`]);
    const r = spawnSync('node', [BIN, 'render', '--extraction', ex, '--out-dir', d, '--lang', 'tlh'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /unknown --lang "tlh"; using en/);
    assert.ok(readFileSync(join(d, 'report.html'), 'utf8').includes('<html lang="en">'));
    const ok = spawnSync('node', [BIN, 'render', '--extraction', ex, '--out-dir', d, '--lang', 'ja-JP'], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.ok(!/unknown --lang/.test(ok.stderr));
    assert.ok(readFileSync(join(d, 'report.html'), 'utf8').includes('<html lang="ja">'));
  } finally { rmSync(d, { recursive: true, force: true }); }
});
