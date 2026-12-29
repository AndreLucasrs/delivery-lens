// Panel language tables: same keys and same {placeholders} as en, nothing empty.
import { assert, test } from 'orca/testing'
import { LANGS, pickLang, relativeTime, resolveLang, strings, TABLES } from './i18n'
// @ts-ignore: the report's own language list (plain JS)
import { LANGS as REPORT_LANGS } from '../../src/render/i18n.js'

const placeholders = (s: unknown) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

test('the seven languages exist, the same ones the report renders in', () => {
  assert.deepEqual([...LANGS].sort(), ['de', 'en', 'es', 'fr', 'ja', 'pt', 'zh'])
  assert.deepEqual([...LANGS].sort(), [...(REPORT_LANGS as string[])].sort())
})

test('every language has exactly the keys of en, with the same placeholders', () => {
  const en = TABLES.en as Record<string, unknown>
  for (const lang of LANGS) {
    const t = TABLES[lang] as Record<string, unknown>
    assert.deepEqual(Object.keys(en).filter((k) => !(k in t)), [], `missing in ${lang}`)
    assert.deepEqual(Object.keys(t).filter((k) => !(k in en)), [], `extra in ${lang}`)
    for (const [k, v] of Object.entries(t)) {
      assert.equal(typeof v, 'string', `${lang}.${k}`)
      assert.ok(String(v).trim().length > 0, `${lang}.${k} empty`)
      assert.deepEqual(placeholders(v), placeholders(en[k]), `${lang}.${k} placeholders`)
    }
  }
})

test('resolveLang and pickLang: regional variants, auto and unknown', () => {
  assert.equal(resolveLang('pt-PT'), 'pt')
  assert.equal(resolveLang('zh-TW'), 'zh')
  assert.equal(resolveLang('ja_JP'), 'ja')
  assert.equal(resolveLang('tlh'), 'en')
  assert.equal(pickLang('auto', 'de-AT'), 'de')
  assert.equal(pickLang('fr', 'de-AT'), 'fr')
  assert.equal(pickLang('xx', 'ja'), 'ja')
  assert.equal(strings('pt').fmt(TABLES.pt.generated, { files: 2, additions: 3, deletions: 1 }), 'Relatório gerado: 2 arquivos, +3 −1.')
})

test('relativeTime: a few seconds of clock skew never shows a time in the future', () => {
  const rtf = new Intl.RelativeTimeFormat('pt', { numeric: 'auto', style: 'short' })
  const now = 1_000_000_000
  assert.equal(relativeTime(rtf, now + 55_000, now), rtf.format(0, 'second'))
  assert.equal(relativeTime(rtf, now - 120_000, now), rtf.format(-2, 'minute'))
})
