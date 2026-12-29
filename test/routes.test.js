import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routesInFile, mountsFromImporter, joinRoute } from '../src/extract/routes.js';
import { detectRoutes } from '../src/extract/systems.js';
import { extract } from '../src/extract/index.js';
import { makeRepo } from './helpers.js';

const list = (path, text, opts) => routesInFile(path, text, opts).routes.map((r) => `${r.method} ${r.path}`);

test('joinRoute normalises slashes', () => {
  assert.equal(joinRoute('/api/', '/users'), '/api/users');
  assert.equal(joinRoute('', ''), '/');
  assert.equal(joinRoute('users', ':id'), '/users/:id');
});

test('NestJS: multi-line decorators and @Controller prefix', () => {
  const ts = `@Controller('users')
export class UsersController {
  @Get(
    ':id'
  )
  findOne() {}

  @Post()
  create() {}
}
@Controller({ path: 'admin', version: '1' })
export class AdminController {
  @Delete(':id') remove() {}
}`;
  assert.deepEqual(list('src/users.controller.ts', ts), ['GET /users/:id', 'POST /users', 'DELETE /admin/:id']);
  const r = routesInFile('src/users.controller.ts', ts).routes[0];
  assert.deepEqual([r.line, r.endLine], [3, 5]);
});

test('Spring: multi-line mapping and class-level @RequestMapping', () => {
  const java = `@RestController
@RequestMapping("/api/accounts")
public class AccountController {
  @GetMapping(
      value = "/{id}",
      produces = "application/json")
  public Account get() { return null; }

  @PostMapping
  public void create() {}

  @RequestMapping(path = {"/a", "/b"}, method = RequestMethod.PUT)
  public void both() {}
}`;
  assert.deepEqual(list('src/main/java/x/AccountController.java', java), ['GET /api/accounts/{id}', 'POST /api/accounts', 'PUT /api/accounts/a', 'PUT /api/accounts/b']);
  const kt = `@RestController
@RequestMapping(value = ["/v1/items"])
class ItemController {
  @GetMapping("/{id}") fun get() = 1
}`;
  assert.deepEqual(list('src/main/kotlin/x/ItemController.kt', kt), ['GET /v1/items/{id}']);
});

test('FastAPI/Flask: multi-line decorators, APIRouter prefix, include_router, Blueprint', () => {
  const py = `from fastapi import FastAPI, APIRouter
app = FastAPI()
router = APIRouter(
    prefix="/items",
    tags=["items"],
    dependencies=[Depends(auth)],
)

@router.get(
    "/{item_id}",
    response_model=Item,
)
def read_item(item_id: int): ...

@app.get("/health")
def health(): ...

v1 = APIRouter()
v1.include_router(router, prefix="/v1")
app.include_router(v1, prefix="/api")
`;
  assert.deepEqual(list('app/main.py', py), ['GET /api/v1/items/{item_id}', 'GET /health']);
  const flask = `bp = Blueprint("auth", __name__, url_prefix="/auth")
@bp.route("/login", methods=["POST"])
def login(): ...
`;
  assert.deepEqual(list('app/auth.py', flask), ['POST /auth/login']);
});

test('Express: nested mounts in one file, multi-line calls, fastify register prefix', () => {
  const js = `const express = require('express');
const app = express();
const api = express.Router();
const users = express.Router();
users.get(
  '/:id',
  (req, res) => res.json({})
);
api.use('/users', auth, users);
app.use('/api', api);
app.get('/health', h);
`;
  assert.deepEqual(list('src/app.js', js), ['GET /api/users/:id', 'GET /health']);
  const mounts = routesInFile('src/app.js', js).mounts.map((m) => m.path);
  assert.deepEqual(mounts, ['/api/users', '/api']);
  const fst = `export default async function routes(fastify) {
  fastify.route({
    method: 'GET',
    url: '/items/:id',
    handler,
  });
}`;
  assert.deepEqual(list('src/routes.ts', fst, { mounts: [{ export: 'default', prefix: '/v2' }] }), ['GET /v2/items/:id']);
});

test('ASP.NET class [Route] prefix, minimal API MapGroup; Go groups and 1.22 patterns', () => {
  const cs = `[ApiController]
[Route("api/[controller]")]
public class OrdersController : ControllerBase {
  [HttpGet("{id}")]
  public IActionResult Get(int id) => Ok();
}
var todos = app.MapGroup("/todos");
todos.MapGet("/{id}", (int id) => id);`;
  assert.deepEqual(list('Api/OrdersController.cs', cs), ['GET /api/[controller]/{id}', 'GET /todos/{id}']);
  const go = `func main() {
  r := gin.Default()
  v1 := r.Group("/v1")
  v1.GET("/users/:id", getUser)
  mux.HandleFunc("POST /items/{id}", h)
}`;
  assert.deepEqual(list('main.go', go), ['GET /v1/users/:id', 'POST /items/{id}']);
});

test('computed paths and commented-out routes are ignored', () => {
  const js = `const base = '/x';
// app.get('/commented', h)
app.get(base + '/y', h);
app.get(\`/\${name}\`, h);
app.get('/real', h);`;
  assert.deepEqual(list('src/a.js', js), ['GET /real']);
  assert.deepEqual(list('src/Ctl.java', '@GetMapping(PATHS.USERS)\npublic void x() {}'), []);
});

test('mountsFromImporter: Express default/named/require/namespace and FastAPI include_router', () => {
  const files = { './routes/users': 'src/routes/users.js', './routes/orders': 'src/routes/orders.js', './routes/admin': 'src/routes/admin.js', '.routes.users': 'app/routes/users.py', '.orders': 'app/orders.py' };
  const resolve = (_from, spec) => files[spec] || null;
  const js = `import usersRouter from './routes/users';
import { router as ordersRouter } from './routes/orders';
const admin = require('./routes/admin');
const app = express();
const api = express.Router();
app.use('/api', api);
api.use('/users', usersRouter);
api.use('/orders', requireAuth, ordersRouter);
app.use('/admin', admin);
`;
  assert.deepEqual(mountsFromImporter('src/app.js', js, resolve), [
    { file: 'src/routes/users.js', export: 'default', prefix: '/api/users' },
    { file: 'src/routes/orders.js', export: 'router', prefix: '/api/orders' },
    { file: 'src/routes/admin.js', export: 'default', prefix: '/admin' },
  ]);
  const py = `from fastapi import FastAPI
from .routes import users
from .orders import router as orders_router
app = FastAPI()
app.include_router(users.router, prefix="/users")
app.include_router(
    orders_router,
    prefix="/orders",
)
`;
  assert.deepEqual(mountsFromImporter('app/main.py', py, resolve), [
    { file: 'app/routes/users.py', export: 'router', prefix: '/users' },
    { file: 'app/orders.py', export: 'router', prefix: '/orders' },
  ]);
});

test('detectRoutes with contents: added, removed, modified only when the declaration changed', () => {
  const before = "@Controller('users')\nclass C {\n  @Get(':id')\n  one() {}\n  @Get()\n  all() { return 1; }\n}\n";
  const after = "@Controller('users')\nclass C {\n  @Get(\n    ':id/profile'\n  )\n  one() {}\n  @Get()\n  all() { return 2; }\n}\n";
  const added = [{ text: '  @Get(', line: 3 }, { text: "    ':id/profile'", line: 4 }, { text: '  )', line: 5 }, { text: '  all() { return 2; }', line: 8 }];
  const removed = [{ text: "  @Get(':id')", line: 3 }, { text: '  all() { return 1; }', line: 6 }];
  const r = detectRoutes('src/c.ts', 'modified', added, removed, { before, after });
  assert.deepEqual(r.map((x) => `${x.change} ${x.method} ${x.path}`), ['added GET /users/:id/profile', 'removed GET /users/:id']);
  // A prefix change re-keys every route of the controller.
  const after2 = before.replace("'users'", "'accounts'");
  const r2 = detectRoutes('src/c.ts', 'modified', [{ text: "@Controller('accounts')", line: 1 }], [{ text: "@Controller('users')", line: 1 }], { before, after: after2 });
  assert.deepEqual(r2.map((x) => `${x.change} ${x.method} ${x.path}`).sort(), ['added GET /accounts', 'added GET /accounts/:id', 'removed GET /users', 'removed GET /users/:id']);
  // Without contents, the single-line fallback still works.
  assert.deepEqual(detectRoutes('a.js', 'modified', [{ text: "app.get('/x', h)", line: 1 }], []).map((x) => x.path), ['/x']);
});

test('extract: prefixes from a directly imported router file (Express and FastAPI)', async () => {
  const r = makeRepo();
  try {
    r.write('src/app.js', "const express = require('express');\nconst users = require('./routes/users');\nconst app = express();\napp.use('/api/users', users);\n")
      .write('src/routes/users.js', "const router = require('express').Router();\nrouter.get('/', list);\nmodule.exports = router;\n")
      .write('svc/main.py', 'from fastapi import FastAPI\nfrom .orders import router\napp = FastAPI()\napp.include_router(router, prefix="/orders")\n')
      .write('svc/orders.py', 'from fastapi import APIRouter\nrouter = APIRouter()\n')
      .write('svc/__init__.py', '');
    const base = r.commit('base');
    r.write('src/routes/users.js', "const router = require('express').Router();\nrouter.get('/', list);\nrouter.post(\n  '/:id/avatar',\n  upload\n);\nmodule.exports = router;\n")
      .write('svc/orders.py', 'from fastapi import APIRouter\nrouter = APIRouter()\n\n@router.get(\n    "/{order_id}",\n)\ndef get_order(order_id: int): ...\n');
    const head = r.commit('routes');
    const ex = await extract({ repo: r.dir, base, head, provider: 'none' });
    const got = ex.systems.api.map((a) => `${a.change} ${a.method} ${a.path} ${a.file}:${a.line}`).sort();
    assert.deepEqual(got, ['added GET /orders/{order_id} svc/orders.py:4', 'added POST /api/users/:id/avatar src/routes/users.js:3']);
  } finally { r.cleanup(); }
});

test('migrations: multi-line statements, partially edited statements, Liquibase, EF', async () => {
  const { detectDb, codeMigrationOperations } = await import('../src/extract/systems.js');
  const before = 'CREATE TABLE invoices (\n  id int\n);\nALTER TABLE users\n  ADD COLUMN\n  fax text;\n';
  const after = 'CREATE TABLE invoices (\n  id int\n);\nALTER TABLE users\n  ADD COLUMN\n  phone text;\n';
  const d = detectDb('db/migrations/001_init.sql', 'modified', before, after, [{ text: '  phone text;', line: 6 }], [{ text: '  fax text;', line: 6 }]);
  assert.deepEqual(d.operations.map((o) => `${o.op}:${o.target}:${o.detail}`), ['add column:users:phone']);
  const alembic = codeMigrationOperations("op.add_column(\n    'users',\n    sa.Column(\n        'phone',\n        sa.String(),\n    ),\n)\nop.create_table(\n    'carts',\n)");
  assert.deepEqual(alembic.map((o) => `${o.op}:${o.target}:${o.detail}`).sort(), ['add column:users:phone', 'create table:carts:null']);
  const django = codeMigrationOperations("migrations.AddField(\n    model_name='order',\n    name='status',\n    field=models.CharField(),\n)");
  assert.equal(`${django[0].op}:${django[0].target}:${django[0].detail}`, 'add field:order:status');
  const xml = codeMigrationOperations('<changeSet id="1">\n  <createTable tableName="orders">\n    <column name="id" type="int"/>\n  </createTable>\n  <addColumn tableName="users">\n    <column name="phone" type="varchar(20)"/>\n  </addColumn>\n</changeSet>');
  assert.deepEqual(xml.map((o) => `${o.op}:${o.target}:${o.detail}`).sort(), ['add column:users:phone', 'create table:orders:null']);
  const yml = codeMigrationOperations('databaseChangeLog:\n  - changeSet:\n      changes:\n        - createTable:\n            schemaName: public\n            tableName: carts\n');
  assert.deepEqual(yml.map((o) => `${o.op}:${o.target}`), ['create table:carts']);
  const ef = codeMigrationOperations('migrationBuilder.AddColumn<string>(\n    name: "Phone",\n    table: "Users",\n    type: "nvarchar(20)",\n    nullable: true);');
  assert.deepEqual(ef.map((o) => `${o.op}:${o.target}:${o.detail}`), ['add column:Users:Phone']);
});
