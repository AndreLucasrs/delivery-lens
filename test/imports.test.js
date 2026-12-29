import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseImports, makeResolver, parseJsonc, buildImportGraph } from '../src/extract/imports.js';

test('parseJsonc: comments, trailing commas, strings with slashes', () => {
  assert.deepEqual(parseJsonc('{\n  // c\n  "a": "http://x/*y*/", /* b */\n  "l": [1, 2,],\n}'), { a: 'http://x/*y*/', l: [1, 2] });
  assert.equal(parseJsonc('{ nope'), null);
});

test('tsconfig paths: wildcards, multiple targets, baseUrl, extends one level, jsconfig', () => {
  const files = ['tsconfig.base.json', 'apps/web/tsconfig.json', 'apps/web/src/page.tsx', 'apps/web/src/ui/button.tsx', 'apps/web/generated/ui/icon.ts',
    'libs/shared/src/index.ts', 'libs/shared/src/date/format.ts', 'apps/web/src/env.ts', 'apps/js/jsconfig.json', 'apps/js/lib/util.js', 'apps/js/main.js'];
  const extra = new Map([
    ['tsconfig.base.json', '{\n  // shared aliases\n  "compilerOptions": {\n    "paths": {\n      "@shared": ["libs/shared/src/index.ts"],\n      "@shared/*": ["libs/shared/src/*"],\n    },\n  },\n}'],
    ['apps/web/tsconfig.json', '{ "extends": "../../tsconfig.base.json", "compilerOptions": { "baseUrl": ".", "paths": { "@ui/*": ["src/ui/*", "generated/ui/*"], "env": ["src/env.ts"] } } }'],
    ['apps/js/jsconfig.json', '{ "compilerOptions": { "baseUrl": "." } }'],
  ]);
  const r = makeResolver(files, extra);
  const from = 'apps/web/src/page.tsx';
  assert.equal(r(from, '@ui/button'), 'apps/web/src/ui/button.tsx');
  assert.equal(r(from, '@ui/icon'), 'apps/web/generated/ui/icon.ts', 'second target');
  assert.equal(r(from, 'env'), 'apps/web/src/env.ts', 'exact pattern');
  assert.equal(r(from, 'src/env'), 'apps/web/src/env.ts', 'baseUrl');
  // child redefines paths, so the base paths no longer apply (TypeScript semantics) ...
  assert.equal(r(from, '@shared/date/format'), null);
  // ... but a config that only extends inherits them, relative to the base config dir
  const extra2 = new Map([...extra, ['apps/web/tsconfig.json', '{ "extends": "../../tsconfig.base.json" }']]);
  const r2 = makeResolver(files, extra2);
  assert.equal(r2(from, '@shared/date/format'), 'libs/shared/src/date/format.ts');
  assert.equal(r2(from, '@shared'), 'libs/shared/src/index.ts');
  assert.equal(r(from, 'react'), null);
  assert.equal(r('apps/js/main.js', 'lib/util'), 'apps/js/lib/util.js', 'jsconfig baseUrl');
});

test('Java and Kotlin imports map to src/main/java|kotlin by package', () => {
  const files = ['billing/src/main/java/com/acme/billing/Invoice.java', 'billing/src/main/java/com/acme/billing/Tax.java', 'app/src/main/kotlin/com/acme/app/App.kt', 'app/src/test/kotlin/com/acme/app/AppTest.kt'];
  const java = parseImports('x.java', 'package com.acme.app;\nimport com.acme.billing.Invoice;\nimport static com.acme.billing.Tax.rate;\nimport com.acme.billing.*;\nimport java.util.List;\n');
  assert.deepEqual(java.sort(), ['com.acme.billing.*', 'com.acme.billing.Invoice', 'com.acme.billing.Tax.rate', 'java.util.List']);
  assert.deepEqual(parseImports('x.kt', 'import com.acme.app.App\nimport com.acme.billing.Invoice as Inv\n').sort(), ['com.acme.app.App', 'com.acme.billing.Invoice']);
  const r = makeResolver(files);
  const from = 'app/src/main/kotlin/com/acme/app/App.kt';
  assert.equal(r(from, 'com.acme.billing.Invoice'), 'billing/src/main/java/com/acme/billing/Invoice.java');
  assert.equal(r(from, 'com.acme.billing.Tax.rate'), 'billing/src/main/java/com/acme/billing/Tax.java', 'static member');
  assert.deepEqual(r(from, 'com.acme.billing.*'), ['billing/src/main/java/com/acme/billing/Invoice.java', 'billing/src/main/java/com/acme/billing/Tax.java']);
  assert.equal(r('app/src/test/kotlin/com/acme/app/AppTest.kt', 'com.acme.app.App'), from);
  assert.equal(r(from, 'java.util.List'), null);
});

test('Rust: mod declarations and use crate/self/super paths', () => {
  const files = ['Cargo.toml', 'src/main.rs', 'src/db.rs', 'src/api/mod.rs', 'src/api/users.rs', 'src/api/orders/mod.rs', 'src/util/time.rs'];
  const imps = parseImports('src/main.rs', 'mod db;\npub mod api;\nuse crate::api::users::User;\nuse crate::util::{time, time::now as n};\nuse std::io;\n');
  assert.deepEqual(imps.sort(), ['crate::api::users::User', 'crate::util::time', 'crate::util::time::now', 'mod:api', 'mod:db']);
  const r = makeResolver(files);
  assert.equal(r('src/main.rs', 'mod:db'), 'src/db.rs');
  assert.equal(r('src/main.rs', 'mod:api'), 'src/api/mod.rs');
  assert.equal(r('src/api/mod.rs', 'mod:users'), 'src/api/users.rs');
  assert.equal(r('src/api/mod.rs', 'mod:orders'), 'src/api/orders/mod.rs');
  assert.equal(r('src/main.rs', 'crate::api::users::User'), 'src/api/users.rs', 'item stripped');
  assert.equal(r('src/main.rs', 'crate::util::time::now'), 'src/util/time.rs');
  assert.equal(r('src/api/users.rs', 'super::orders'), 'src/api/orders/mod.rs');
  assert.equal(r('src/api/mod.rs', 'self::users'), 'src/api/users.rs');
  assert.equal(r('src/api/users.rs', 'super::super::db'), 'src/db.rs');
});

test('C#: using maps to files declaring the namespace (best effort)', () => {
  const files = ['Api/Program.cs', 'Domain/Order.cs', 'Domain/Customer.cs', 'Domain/Util/Money.cs'];
  const extra = new Map([
    ['Domain/Order.cs', 'namespace Acme.Domain;\npublic class Order {}'],
    ['Domain/Customer.cs', 'namespace Acme.Domain\n{\n  public class Customer {}\n}'],
    ['Domain/Util/Money.cs', 'namespace Acme.Domain.Util;\npublic static class Money {}'],
  ]);
  assert.deepEqual(parseImports('a.cs', 'using System;\nusing Acme.Domain;\nglobal using static Acme.Domain.Util.Money;\nusing M = Acme.Domain.Util;\n').sort(), ['Acme.Domain', 'Acme.Domain.Util', 'Acme.Domain.Util.Money', 'System']);
  const r = makeResolver(files, extra);
  assert.deepEqual(r('Api/Program.cs', 'Acme.Domain'), ['Domain/Customer.cs', 'Domain/Order.cs']);
  assert.equal(r('Api/Program.cs', 'Acme.Domain.Util.Money'), 'Domain/Util/Money.cs');
  assert.equal(r('Api/Program.cs', 'System'), null);
});

test('buildImportGraph: tsconfig aliases, Java, Rust and C# edges', () => {
  const allFiles = ['tsconfig.json', 'src/a.ts', 'src/lib/b.ts', 'svc/src/main/java/x/A.java', 'svc/src/main/java/x/B.java', 'rs/src/main.rs', 'rs/src/db.rs', 'cs/A.cs', 'cs/B.cs'];
  const texts = {
    'tsconfig.json': '{ "compilerOptions": { "paths": { "#lib/*": ["./src/lib/*"] } } }',
    'src/a.ts': "import { b } from '#lib/b';",
    'svc/src/main/java/x/A.java': 'package x;\nimport x.B;\n',
    'svc/src/main/java/x/B.java': 'package x;\n',
    'rs/src/main.rs': 'mod db;\n',
    'rs/src/db.rs': '',
    'cs/A.cs': 'namespace N.A;\nusing N.B;\n',
    'cs/B.cs': 'namespace N.B;\n',
  };
  const g = buildImportGraph({ changed: ['src/lib/b.ts', 'svc/src/main/java/x/B.java', 'rs/src/db.rs', 'cs/B.cs'], allFiles, read: (ps) => new Map(ps.filter((p) => p in texts).map((p) => [p, texts[p]])) });
  assert.deepEqual(g.edges.map((e) => `${e.from} -> ${e.to}`), ['cs/A.cs -> cs/B.cs', 'rs/src/main.rs -> rs/src/db.rs', 'src/a.ts -> src/lib/b.ts', 'svc/src/main/java/x/A.java -> svc/src/main/java/x/B.java']);
});
