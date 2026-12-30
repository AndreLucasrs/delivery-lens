# Referência

[← README](../README.pt-BR.md) · [Por que agnóstico de provedor](#por-que-agnóstico-de-provedor) · [Início rápido](#início-rápido) · [As duas camadas](#as-duas-camadas) · [Extraído × inferido](#extraído--inferido) · [Contrato da narrativa](#contrato-da-narrativa) · [Contrato com a fábrica (`--context <dir>`)](#contrato-com-a-fábrica---context-dir) · [Testes](#testes) · [O que não foi testado](#o-que-não-foi-testado) · [Estrutura](#estrutura)

## Por que agnóstico de provedor

A entrada principal é o git: `--repo`, `--base`, `--head`. Tudo que importa para entender a entrega está no diff, e o diff é igual no GitHub, GitLab, Azure DevOps, Bitbucket ou Gitea. O provedor só entra para metadados opcionais do PR/MR (título, descrição, autor, item de trabalho, status do CI). Se não houver CLI nem token, o relatório sai sem essa parte.

| Provedor | Detecção pelo remote | Metadados via |
|---|---|---|
| GitHub | `github.com`, GHE | `gh pr view` |
| GitLab | `gitlab.com`, `gitlab.*` | `glab mr view` |
| Azure DevOps | `dev.azure.com`, `ssh.dev.azure.com`, `*.visualstudio.com` | `az repos pr list` + work items + policies |
| Bitbucket Cloud | `bitbucket.org` | REST com `BITBUCKET_TOKEN` ou `BITBUCKET_USERNAME` + `BITBUCKET_APP_PASSWORD` |
| Gitea/Forgejo | `codeberg.org`, hosts com `gitea`/`forgejo` | `tea pulls list` |

`--provider <nome>` força o provedor; `--provider none` desliga a consulta. Credenciais no remote (`https://user:token@host/...`) são removidas antes de gravar. Tokens nunca são impressos, logados nem gravados, e o stderr das CLIs é descartado.

## Início rápido

```bash
delivery-lens run --repo ../meu-projeto --out-dir /tmp/review
open /tmp/review/report.html
```

Com narrativa e contexto da fábrica:

```bash
delivery-lens extract --repo ../meu-projeto --base origin/main --head HEAD --out /tmp/review/extraction.json
# um agente escreve /tmp/review/narrative.json (veja skills/delivery-lens/SKILL.md)
delivery-lens render --extraction /tmp/review/extraction.json \
  --narrative /tmp/review/narrative.json --context ../meu-projeto/factory/jobs/job-0001 --out-dir /tmp/review
```

Comandos:

```
delivery-lens extract  [--repo .] [--base <rev>] [--head HEAD] [--worktree] [--provider auto|github|gitlab|azure|bitbucket|gitea|none] [--out extraction.json]
delivery-lens render   --extraction <file> [--narrative <file>] [--context <dir>] [--out-dir <dir>] [--lang <código>]
delivery-lens run      extract + render (mesmas opções; --out-dir padrão ./delivery-lens-out)
delivery-lens validate <narrative.json> [--extraction <file>]
```

Sem `--base`, usa o merge-base de `--head` com o branch padrão do remote (`origin/HEAD`, depois `origin/main`, `origin/master`…). Se o head for o próprio branch padrão, usa `head~1`. `--worktree` inclui mudanças não commitadas e arquivos não rastreados.

Códigos de saída: 0 ok, 1 erro de uso ou execução, 2 narrativa inválida.

### Idioma (`--lang`)

O relatório e os diagramas saem no idioma de `--lang` (padrão `pt`):

| Código | Idioma |
|---|---|
| `pt` | português (Brasil), `<html lang="pt-BR">` |
| `en` | inglês |
| `es` | espanhol |
| `de` | alemão |
| `fr` | francês |
| `zh` | chinês simplificado, `<html lang="zh-CN">` |
| `ja` | japonês |

Variantes regionais caem no idioma base (`pt-PT` → `pt`, `en-GB` → `en`, `zh-TW` → `zh`). Código desconhecido vira `en`, com um aviso no stderr. Números e datas usam `Intl` com o locale escolhido.

Só o texto da interface é traduzido (títulos, rótulos, legendas, avisos, títulos dos diagramas). O que o agente escreveu em `narrative.json` aparece como está, em qualquer idioma. O CSS inclui fontes CJK do sistema (PingFang SC, Hiragino Sans, Noto Sans CJK, Microsoft YaHei, Yu Gothic), e a largura das caixas no SVG e no `.excalidraw` conta caracteres CJK como ~1em.

As tabelas ficam em [`src/render/locales/`](src/render/locales); `en.js` é a referência. `test/i18n.test.js` falha se algum idioma tiver chave a mais, a menos ou placeholder (`{n}`) diferente.

## As duas camadas

### 1. `extract`: fatos determinísticos

Gera `extraction.json`. Mesma entrada, mesma saída (os testes conferem). Todo item leva `source: "extracted"`.

- **Arquivos**: status (added, modified, deleted, renamed com similaridade, copied, typechange), adições e remoções, binário, linguagem, papel (code, test, docs), módulo.
- **Módulos**: diretório de primeiro nível, ou dois níveis em monorepos (`apps/x`, `packages/x`, `services/x`, `internal/x`…).
- **Dependências**: package.json, composer.json, pyproject.toml (PEP 621, optional-dependencies, Poetry), requirements*.txt, go.mod, pom.xml (com `${propriedades}`), build.gradle(.kts), *.csproj/*.fsproj/Directory.Packages.props, Cargo.toml, Gemfile. Lista adicionadas, removidas e atualizadas, com o tipo de bump (major, minor, patch, downgrade). Lockfiles aparecem como "lockfile alterado", sem parse.
- **API**: as rotas são lidas do arquivo inteiro na base e no head e comparadas: só no head = adicionada, só na base = removida, nas duas com a declaração numa linha alterada = modificada. A declaração pode ocupar várias linhas. Frameworks: Express/Fastify/Koa/Hono, Fastify `route({method,url})`, FastAPI/Flask, Spring (`@GetMapping`…), ASP.NET (atributos e minimal APIs), Go (net/http, gin, echo, chi, `"GET /x"` do Go 1.22), NestJS. Rotas por arquivo: Next.js app router (`route.ts`), pages/api, SvelteKit `+server.ts`. Sem o conteúdo do arquivo, volta à regex de uma linha nas linhas alteradas.

  | Origem do prefixo | Exemplo → resultado |
  |---|---|
  | Controller do NestJS | `@Controller('users')` + `@Get(':id')` → `/users/:id` |
  | Classe no Spring / ASP.NET | `@RequestMapping("/api")` na classe, `[Route("api/[controller]")]` |
  | FastAPI / Flask | `APIRouter(prefix=…)`, `include_router(r, prefix=…)`, `Blueprint(url_prefix=…)`, `register_blueprint` |
  | Express / Fastify | `app.use('/api', router)` + `router.get('/users')` → `/api/users`, cadeias de `use`, `register(plugin, { prefix })` |
  | Go / minimal APIs | `v1 := r.Group("/v1")`, `app.MapGroup("/todos")` |
  | Outro arquivo | um nível: o arquivo que importa o do router e o monta (`app.use`, `include_router`, `register`) |

  Caminhos ou prefixos calculados em tempo de execução (variáveis, concatenação, laços, config, `setGlobalPrefix`, `RouterModule`) não são resolvidos.
- **Banco**: diff de modelos e campos do Prisma; migrations SQL (create/drop/alter table, índices, views, types, extensions); migrations em código (Alembic, Django, Rails, Knex, TypeORM, Sequelize, EF Core, Liquibase XML/YAML). Numa migration modificada, as operações das duas revisões são comparadas, então um comando em várias linhas conta mesmo quando só uma delas mudou. Arquivos de modelo ORM (JPA/TypeORM `@Entity`, SQLAlchemy, Django, Sequelize, Mongoose, GORM, Drizzle, EF `DbSet`).
- **Infra**: Dockerfile (FROM/EXPOSE), compose (serviços), Terraform (resources, data, modules), Kubernetes (kind/nome), Helm, arquivos de plataforma (fly.toml, vercel.json, serverless…).
- **CI**: `.github/workflows`, `.gitlab-ci.yml`, `azure-pipelines*.yml`, `bitbucket-pipelines.yml`, `.gitea/workflows`, `.forgejo/workflows`, Jenkinsfile, CircleCI, Woodpecker. Jobs/stages adicionados e removidos.
- **Config**: `.env*` (só os **nomes** das variáveis, nunca os valores), JSON/YAML (chaves de primeiro nível), tsconfig, eslint, application.yml, appsettings, Makefile, CODEOWNERS etc.
- **Grafo de imports**: fica só com os arquivos alterados e os vizinhos diretos (quem eles importam e quem importa eles). Acima de 6.000 arquivos-fonte, só os alterados são lidos.

  | Linguagem | Resolvido |
  |---|---|
  | JS/TS | relativo, `.js` apontando para `.ts`, `index.*`, pacotes do workspace; `compilerOptions.paths` + `baseUrl` do `tsconfig.json`/`jsconfig.json` mais próximo (curingas, vários alvos, `extends` um nível, comentários e vírgula sobrando); `@/` e `~/` como reserva |
  | Python | relativo e absoluto |
  | Go | pelo `module` do go.mod |
  | Java / Kotlin | `import a.b.C` → `**/src/(main\|test)/(java\|kotlin)/a/b/C.*`; membros estáticos e tipos aninhados → o arquivo da classe; `a.b.*` → os arquivos do pacote (até 20). Referência no mesmo pacote sem import não vira aresta |
  | Rust | `mod x;` e `use crate::/self::/super::` → `x.rs` ou `x/mod.rs` (o nome de item no fim é descartado). Outros crates não são seguidos |
  | C# | `using Ns;` → arquivos que declaram `namespace Ns` (até 20); `using static Ns.Tipo` → `Tipo.cs` em `Ns`. Melhor esforço: tipo usado sem `using` não vira aresta |
- **Diff inline**: no máximo 400 linhas por arquivo e 12.000 no total. Arquivos sensíveis (`.env`, `*.pem`, `*.key`, `id_rsa`, `secrets.*`, `credentials.*`) nunca têm o diff embutido.

### 2. `render`: relatório e diagramas

Lê `extraction.json`, e opcionalmente `narrative.json` e `--context <dir>`. Escreve:

- `report.html`: CSS, JS e SVG inline, sem CDN, claro e escuro via `prefers-color-scheme`, legível no celular: abaixo de 560 px as tabelas viram linhas com rótulo, e diagramas largos mantêm rolagem própria ("ajustar" só começa ligado se encolher o diagrama no máximo 1,6×).
- `diagrams/<id>.excalidraw`: um por diagrama (`architecture`, `file-graph`, `flow-*`, `flowchart-*`, `timeline`, mais `architecture-grouped`/`file-graph-grouped` em grafos densos). Retângulos, elipses e losangos com texto vinculado (`containerId` + `boundElements`), setas com `startBinding`/`endBinding` apontando para as formas, e as formas listando a seta de volta. O botão "baixar .excalidraw" no HTML embute o mesmo JSON como `data:`, então o relatório sozinho já basta.

Seções: cabeçalho (título, provedor, base..head, autor, CI, itens de trabalho), Pedido × Entregue, mapa de mudanças (treemap + tabela de módulos), arquitetura (módulos e grafo de arquivos), sistemas tocados, fluxos, linha do tempo da fábrica, riscos e testes, arquivos com diff recolhível e filtro.

**Layout dos diagramas**: camadas determinísticas, sem biblioteca. Quebra de ciclos por DFS em ordem alfabética, camada pelo caminho mais longo, nós virtuais nas arestas longas (para a seta passar por uma vaga reservada em vez de atravessar caixas), ordenação por baricentro em 6 passadas com desempate pelo id, e arestas ortogonais com cantos arredondados. Arquitetura e grafo de arquivos vão da esquerda para a direita; fluxogramas de cima para baixo. Nós sem arestas vão para uma grade separada. Quando a mudança inteira está em um ou dois módulos (uma feature dentro de `src/`, por exemplo), a arquitetura aproxima e agrupa pelos dois diretórios abaixo do prefixo comum. Sequência: colunas espaçadas pelo tamanho da maior mensagem entre elas.

**Grafos densos**: quando a arquitetura ou o grafo de arquivos desenha mais de 40 arestas, o relatório mostra primeiro um grafo agrupado (arquivos por diretório, módulos pelo diretório pai, subindo um nível de diretório por vez até ficar com 40 arestas ou menos, sem virar uma caixa só); cada aresta leva a contagem de imports. O grafo completo fica numa seção recolhida "Mostrar o grafo completo" e também é exportado. Por que 40: o grafo de arquivos mostra no máximo 36 nós, então acima de 40 arestas cada nó tem em média mais de duas ligações, os canais entre colunas levam várias setas paralelas e os cruzamentos se acumulam; abaixo disso o grafo completo ainda dá para seguir e agrupar só esconderia detalhe.

## Extraído × inferido

| Origem | Badge | Vem de |
|---|---|---|
| `extracted` | EXTRAÍDO | git, pelo `extract`. Determinístico. |
| `inferred` | INFERIDO (IA), borda tracejada | `narrative.json`, escrito por um agente |
| `provider` | PROVEDOR | CLI ou API do provedor |
| `factory` | FÁBRICA | arquivos do `--context` |

Fluxos de sequência, fluxogramas, resumo do que foi entregue, lacunas, riscos e evidência de testes são sempre inferidos. Mapa de mudanças, arquitetura, sistemas e lista de arquivos são sempre extraídos.

## Contrato da narrativa

`narrative.json` é escrito por um agente (Claude Code, Codex, Copilot, Pi…), nunca pela ferramenta. Esquema: [`schema/narrative.schema.json`](schema/narrative.schema.json). Exemplo: [`examples/narrative.example.json`](examples/narrative.example.json). Instruções para o agente: [`skills/delivery-lens/SKILL.md`](skills/delivery-lens/SKILL.md).

Campos: `version` ("1"), `agent`, `summary` (`requested`, `delivered`, `gaps`), `highlights`, `flows` (participantes + passos com `kind` sync/async/return e `changed`), `flowcharts` (nós start/end/process/decision/io + arestas), `risks` (low/medium/high), `tests` (`evidence` com pass/fail/skipped/unknown, `notTested`). Quase tudo aceita `files` para citar a origem.

O render valida antes de desenhar: esquema (tipos, enums, obrigatórios, propriedades desconhecidas, padrão dos ids) e semântica (passo com participante não declarado, aresta para nó inexistente, ids duplicados). Erro sai assim e com código 2:

```
narrative n.json is invalid:
  - $.summary: missing required property "delivered"
  - $.flows[0].steps[2].to: unknown participant "cache" (declare it in participants)
```

Arquivo citado que não está no diff vira aviso no rodapé do relatório.

## Contrato com a fábrica (`--context <dir>`)

O diretório do job pode ter (tudo opcional):

```
job.json            { id, type, title, card, base, head, status, rounds }
intake.md           -> "Pedido"
spec.md             -> "Pedido"
round-N/build.md
round-N/gate.txt    -> pass/fail (gate: pass, exit code 0, "3 failed", PASS/FAIL...)
round-N/review-*.md -> veredito (Verdict: APPROVE / REQUEST_CHANGES, aprovado, LGTM...)
decision.md
```

Card, intake e spec aparecem como "Pedido"; o diff é a "Entrega". As rodadas viram uma linha do tempo (também exportada como `.excalidraw`) com o resultado do gate e o veredito de cada revisor. Um exemplo está em [`examples/factory-job`](examples/factory-job). A [shine-software-factory](https://github.com/AndreLucasrs/shine-software-factory) grava exatamente esse formato.

## Testes

`npm test` (node:test, sem dependências) roda 111 testes; `orca plugin test .` confere o plugin do Orca.

- Extração em repositórios git criados em diretório temporário: rename com `oldPath`, deleção, binário, adição, bump de dependências (npm, pyproject, go.mod), rotas Express/FastAPI/Go, migration SQL e diff do Prisma, Dockerfile, compose, Terraform, k8s, CI dos cinco provedores (GitHub, GitLab, Azure, Bitbucket, Gitea), nomes de variáveis do `.env.example` sem valores, grafo de imports JS/TS/Python/Go, `--worktree` com arquivo não rastreado, base padrão pelo merge-base, remoção de credenciais do remote, determinismo.
- Parsers isolados: pom com propriedades, csproj, Cargo, Poetry, requirements, Gradle, regex de rotas (Express, Fastify, FastAPI, Flask, Spring, ASP.NET, Go, NestJS), rotas por arquivo, migrations em código, ORM, jobs de CI, parser de diff unificado, resolução de imports em monorepo.
- Rotas: declarações em várias linhas de NestJS/Spring/FastAPI/Express, cada origem de prefixo da tabela acima, prefixo vindo de um arquivo que importa (Express e FastAPI, num repositório git temporário), adicionada/removida/modificada a partir do conteúdo, rotas calculadas e comentadas ignoradas. Migrations: SQL em várias linhas editado em parte, Alembic/Django em várias linhas, Liquibase XML/YAML, EF.
- Imports: paths do tsconfig/jsconfig (curingas, vários alvos, padrão exato, `extends`, JSONC), Java/Kotlin (classe, estático, curinga), Rust (`mod`, `crate`/`self`/`super`), namespaces de C#, e as arestas resultantes.
- Grafos densos: contagem na agregação, subida por diretório, limite 40/41, determinismo, arquitetura agrupada, visão agrupada primeiro com o grafo completo recolhido e os dois exportados.
- Largura de celular: o CSS tem as regras de celular e toda célula de tabela tem rótulo. Conferido à mão numa viewport emulada de 390×844 (escala 3) no Chrome via puppeteer, no relatório de exemplo e num branch real de dois commits: sem rolagem horizontal da página, sem rótulo cortado.
- Provedores: detecção por URL (https, ssh, scp, Azure nas três formas, subgrupos do GitLab), mapeamento dos payloads de gh/glab/az/tea/Bitbucket com exec e fetch falsos, degradação sem CLI, sem branch ou sem credenciais, token do Bitbucket fora da saída.
- Narrativa: exemplo válido, erros de esquema e semânticos com mensagens claras, aviso de arquivo citado fora do diff.
- Diagramas: layout sem sobreposição e determinístico, ciclos roteados, Excalidraw válido (ids únicos, bindings resolvendo nos dois sentidos, texto com container que o lista), saída determinística, validador pegando documentos quebrados, escape de rótulos no SVG.
- Relatório: sem recurso externo (nenhum `<link>`, `<script src>`, `<img>`, e todo `http(s)` só em `<a>` de conteúdo), todas as seções, badges certos por seção, timeline da fábrica, escape de HTML vindo da narrativa, funcionamento sem narrativa e sem contexto, CLI com código 2 para narrativa inválida.
- Idiomas: todos com as mesmas chaves e placeholders.
- Rodado de ponta a ponta em um repositório real (21 arquivos, uma feature TypeScript) com narrativa escrita a partir do diff, e num diff de 5.000+ arquivos para ver se aguenta (aguenta; o HTML fica com ~5 MB).

## O que não foi testado

- Os `.excalidraw` são validados contra a estrutura do esquema do Excalidraw (campos obrigatórios, bindings, containers) e foram conferidos visualmente no plugin do Excalidraw do Orca; não há teste automático que os abra no excalidraw.com ou no Orca.
- As CLIs reais `glab`, `tea` e `az repos pr` e a API do Bitbucket: só payloads simulados. O `gh` real rodou (sem PR para o branch, degradou como esperado).
- Largura de celular: viewport emulada de 390 px no Chrome de desktop, não um celular de verdade nem o Safari.
- Rotas: caminhos e prefixos calculados em tempo de execução; montagens a mais de um arquivo de distância; `RouterModule`/`setGlobalPrefix` do NestJS; arquivos de rotas do Rails/Laravel. Prefixos de outros arquivos no lado da base vêm do grafo de imports do head.
- Imports: Java/Kotlin fora de `src/(main|test)/(java|kotlin)`, referência no mesmo pacote, funções de topo do Kotlin; Rust entre crates e `#[path]`; tipos de C# usados sem `using`; `extends` do tsconfig vindo de pacote ou com mais de um nível; acima de 6.000 arquivos-fonte o índice de namespaces de C# só vê os arquivos alterados.

## Estrutura

```
bin/delivery-lens.js        CLI
src/git.js                  git via execFileSync (sem shell)
src/extract/                diff, módulos, manifests, sistemas, imports, orquestração
src/providers/              detecção pelo remote + metadados opcionais
src/narrative.js            validador (subconjunto de JSON Schema + checagens semânticas)
src/context.js              leitura do job da fábrica
src/render/                 layout, cenas, SVG, Excalidraw, HTML
src/render/locales/         textos da interface por idioma (pt, en, es, de, fr, zh, ja)
schema/narrative.schema.json
skills/delivery-lens/SKILL.md
.claude-plugin/ .codex-plugin/ .cursor-plugin/ .agents/ plugin.json gemini-extension.json   manifestos de plugin para agentes (mesma skill)
examples/                   narrativa e job da fábrica de exemplo
test/                       node:test
```
