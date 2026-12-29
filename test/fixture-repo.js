// Builds a synthetic repository with one "delivery" commit touching every system type.
import { makeRepo, binaryBytes } from './helpers.js';

const LONG_DOC = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the original architecture notes for the sample shop.`).join('\n') + '\n';

export function buildFixtureRepo() {
  const r = makeRepo();
  r.write('package.json', JSON.stringify({ name: 'sample-shop', version: '1.0.0', dependencies: { 'left-pad': '^1.0.0', 'old-lib': '2.0.0' }, devDependencies: { vitest: '1.0.0' } }, null, 2))
    .write('src/index.js', "import { add } from './util.js';\nconsole.log(add(1, 2));\n")
    .write('src/util.js', 'export const add = (a, b) => a + b;\n')
    .write('src/legacy.js', "export const legacy = () => 'old';\n")
    .write('docs/old-notes.md', LONG_DOC)
    .write('assets/logo.png', binaryBytes(1))
    .write('server/routes.js', "const app = require('express')();\napp.get('/health', (req, res) => res.send('ok'));\nmodule.exports = app;\n")
    .write('prisma/schema.prisma', 'model User {\n  id    Int    @id\n  email String @unique\n}\n')
    .write('svc/pyproject.toml', '[project]\nname = "svc"\ndependencies = [\n  "fastapi>=0.100",\n  "requests==2.31.0",\n]\n')
    .write('svc/app/main.py', 'from fastapi import FastAPI\napp = FastAPI()\n')
    .write('gosvc/go.mod', 'module example.invalid/gosvc\n\ngo 1.22\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.0\n)\n')
    .write('gosvc/main.go', 'package main\n\nfunc main() {}\n')
    .write('.env.example', 'DATABASE_URL=postgres://localhost/app\nPORT=3000\n');
  const base = r.commit('chore: initial sample shop');

  // --- the delivery ---
  r.write('package.json', JSON.stringify({ name: 'sample-shop', version: '1.1.0', dependencies: { 'left-pad': '^1.3.0', zod: '3.22.0' }, devDependencies: { vitest: '2.0.0' } }, null, 2))
    .write('src/feature.ts', "import { add } from './util.js';\nexport const total = (xs: number[]) => xs.reduce(add, 0);\n")
    .write('src/index.js', "import { add } from './util.js';\nimport { total } from './feature';\nconsole.log(add(1, 2), total([1]));\n")
    .rm('src/legacy.js')
    .mv('docs/old-notes.md', 'docs/architecture.md')
    .write('assets/logo.png', binaryBytes(2))
    .write('server/routes.js', "const app = require('express')();\napp.get('/healthz', (req, res) => res.send('ok'));\napp.post('/orders', (req, res) => res.status(201).end());\nmodule.exports = app;\n")
    .write('prisma/schema.prisma', 'model User {\n  id    Int    @id\n  email String @unique\n  name  String?\n}\n\nmodel Order {\n  id     Int @id\n  userId Int\n}\n')
    .write('prisma/migrations/20240101000000_orders/migration.sql', 'CREATE TABLE "Order" (id INTEGER PRIMARY KEY, "userId" INTEGER);\nALTER TABLE "User" ADD COLUMN "name" TEXT;\nCREATE INDEX order_user_idx ON "Order"("userId");\n')
    .write('svc/pyproject.toml', '[project]\nname = "svc"\ndependencies = [\n  "fastapi>=0.110",\n  "httpx>=0.27",\n]\n')
    .write('svc/app/main.py', 'from fastapi import FastAPI\nfrom .orders import router\napp = FastAPI()\n\n@app.get("/orders/{order_id}")\ndef get_order(order_id: int):\n    return {}\n')
    .write('svc/app/orders.py', 'from fastapi import APIRouter\nrouter = APIRouter()\n')
    .write('svc/app/__init__.py', '')
    .write('gosvc/go.mod', 'module example.invalid/gosvc\n\ngo 1.22\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.10.0\n\tgithub.com/google/uuid v1.6.0\n)\n')
    .write('gosvc/main.go', 'package main\n\nimport (\n\t"example.invalid/gosvc/handlers"\n)\n\nfunc main() { handlers.Register() }\n')
    .write('gosvc/handlers/h.go', 'package handlers\n\nimport "net/http"\n\nfunc Register() { http.HandleFunc("/ping", nil) }\n')
    .write('.env.example', 'DATABASE_URL=postgres://localhost/app\nPORT=3000\nORDERS_QUEUE_URL=amqp://localhost\n')
    .write('Dockerfile', 'FROM node:24-alpine\nWORKDIR /app\nCOPY . .\nEXPOSE 3000\nCMD ["node","src/index.js"]\n')
    .write('docker-compose.yml', 'services:\n  api:\n    build: .\n  db:\n    image: postgres:16\n')
    .write('infra/main.tf', 'resource "aws_s3_bucket" "assets" {\n  bucket = "sample"\n}\n')
    .write('k8s/deployment.yaml', 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: shop-api\nspec:\n  replicas: 2\n')
    .write('.github/workflows/ci.yml', 'name: ci\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n  lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run lint\n')
    .write('.gitlab-ci.yml', 'stages: [test]\nunit:\n  stage: test\n  script: npm test\n')
    .write('azure-pipelines.yml', 'stages:\n  - stage: Build\n    jobs:\n      - job: Test\n        steps:\n          - script: npm test\n')
    .write('bitbucket-pipelines.yml', 'pipelines:\n  default:\n    - step:\n        name: Test\n        script:\n          - npm test\n')
    .write('.gitea/workflows/ci.yaml', 'on: [push]\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: make\n')
    .write('test/feature.test.js', "import { test } from 'node:test';\ntest('total', () => {});\n");
  const head = r.commit('feat: orders endpoint, schema and CI for every provider');
  return { repo: r, base, head };
}
