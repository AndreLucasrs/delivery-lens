// UI strings for the report chrome. Tables live in ./locales/<code>.js; en is the
// reference and the fallback. The narrative written by an agent is never translated.
import en from './locales/en.js';
import pt from './locales/pt.js';
import es from './locales/es.js';
import de from './locales/de.js';
import fr from './locales/fr.js';
import zh from './locales/zh.js';
import ja from './locales/ja.js';

export const TABLES = { pt, en, es, de, fr, zh, ja };
export const LANGS = Object.keys(TABLES);
export const DEFAULT_LANG = 'pt';

/**
 * Map a user-supplied code (pt, pt-BR, pt_PT, zh-TW, EN-gb…) to a supported one.
 * @returns {{ lang: string, known: boolean }}
 */
export function resolveLang(code) {
  if (code === undefined || code === null || code === '') return { lang: DEFAULT_LANG, known: true };
  const primary = String(code).trim().toLowerCase().split(/[-_]/)[0];
  if (Object.hasOwn(TABLES, primary)) return { lang: primary, known: true };
  return { lang: 'en', known: false };
}

/** Raw table for a code (falls back to en). */
export function strings(code) {
  return TABLES[resolveLang(code).lang];
}

/** Replace {name} placeholders. */
export function fill(str, vars = {}) {
  return String(str).replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : m));
}

/**
 * Table plus locale-aware helpers: T.num(n), T.date(iso), T.fmt(key, vars), T.plural(key, n).
 * Missing keys fall back to en so a partial table never renders "undefined".
 */
export function localize(code) {
  const { lang } = resolveLang(code);
  const table = { ...en, ...TABLES[lang] };
  const locale = table.lang;
  const nf = new Intl.NumberFormat(locale);
  const pr = new Intl.PluralRules(locale);
  const df = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return {
    ...table,
    code: lang,
    num: (n) => nf.format(Number(n || 0)),
    date: (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v ?? '') : df.format(d); },
    fmt: (key, vars) => fill(table[key] ?? key, vars),
    plural: (key, n) => {
      const e = table[key];
      if (!e || typeof e !== 'object') return `${nf.format(n)} ${key}`;
      return fill(e[pr.select(n)] ?? e.other, { n: nf.format(n) });
    },
  };
}
