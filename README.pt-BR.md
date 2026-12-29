# delivery-lens

[English](README.md) | Português

Gera uma revisão visual do que foi entregue entre duas revisões git: um `report.html` (um arquivo só, funciona offline) e um `.excalidraw` por diagrama. Mostra o pedido ao lado da entrega, o mapa de mudanças, a arquitetura afetada, os sistemas tocados (dependências, API, banco, infra, CI, config), fluxos em diagrama de sequência e fluxograma, a linha do tempo da fábrica, riscos, testes e o diff por arquivo.

A ideia vem do GitHub Next Projections, mas sem depender do GitHub.

Repositórios relacionados:

- [orca-software-factory](https://github.com/AndreLucasrs/orca-software-factory): a CLI `factory` chama o delivery-lens no fim de cada job para gerar o relatório.
- [orca-software-factory-plugin](https://github.com/AndreLucasrs/orca-software-factory-plugin): painel do Orca que abre esses relatórios.

## Usar no Orca

[Open in Orca](https://orca.dev/plugins/andrelucasrs.delivery-lens?catalog=community), ou procure "Delivery Lens" nos plugins da comunidade do Orca. Sem npm install: o plugin roda o próprio `src/` deste repositório.
O painel escolhe uma worktree aberta no Orca (base e head já preenchidos), gera o relatório em `<worktree>/.delivery-lens/` (fora do git via `info/exclude`) e o abre no navegador do Orca; cada diagrama `.excalidraw` abre no editor do Orca.
Opcionalmente, inicia a CLI do seu agente (`claude` por padrão, nas configurações do plugin) num terminal do Orca para escrever o `narrative.json` e renderiza de novo. Os relatórios recentes ficam listados por worktree.

## Instalação

Node 22+ (desenvolvido no 24), zero dependências npm.

```bash
npm install -g github:AndreLucasrs/delivery-lens
delivery-lens --help
```

De um clone, `npm link` ou `node bin/delivery-lens.js` também funciona.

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
# um agente escreve /tmp/review/narrative.json (veja skill/SKILL.md)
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
- **API**: regex nas linhas adicionadas e removidas do diff para Express/Fastify/Koa/Hono, Fastify `route({method,url})`, FastAPI/Flask, Spring (`@GetMapping`…), ASP.NET (atributos e minimal APIs), Go (net/http, gin, echo, chi), NestJS. Rotas por arquivo: Next.js app router (`route.ts`), pages/api, SvelteKit `+server.ts`. A mesma rota removida e adicionada vira "modified".
- **Banco**: diff de modelos e campos do Prisma; migrations SQL (create/drop/alter table, índices, views, types, extensions); migrations em código (Alembic, Django, Rails, Knex, TypeORM, Sequelize, EF Core); arquivos de modelo ORM (JPA/TypeORM `@Entity`, SQLAlchemy, Django, Sequelize, Mongoose, GORM, Drizzle, EF `DbSet`).
- **Infra**: Dockerfile (FROM/EXPOSE), compose (serviços), Terraform (resources, data, modules), Kubernetes (kind/nome), Helm, arquivos de plataforma (fly.toml, vercel.json, serverless…).
- **CI**: `.github/workflows`, `.gitlab-ci.yml`, `azure-pipelines*.yml`, `bitbucket-pipelines.yml`, `.gitea/workflows`, `.forgejo/workflows`, Jenkinsfile, CircleCI, Woodpecker. Jobs/stages adicionados e removidos.
- **Config**: `.env*` (só os **nomes** das variáveis, nunca os valores), JSON/YAML (chaves de primeiro nível), tsconfig, eslint, application.yml, appsettings, Makefile, CODEOWNERS etc.
- **Grafo de imports**: JS/TS (relativo, extensão `.js` apontando para `.ts`, `index.*`, alias `@/`, pacotes do workspace), Python (relativo e absoluto) e Go (pelo `module` do go.mod). Fica só com os arquivos alterados e os vizinhos diretos (quem eles importam e quem importa eles). Acima de 6.000 arquivos-fonte, só os alterados são lidos.
- **Diff inline**: no máximo 400 linhas por arquivo e 12.000 no total. Arquivos sensíveis (`.env`, `*.pem`, `*.key`, `id_rsa`, `secrets.*`, `credentials.*`) nunca têm o diff embutido.

### 2. `render`: relatório e diagramas

Lê `extraction.json`, e opcionalmente `narrative.json` e `--context <dir>`. Escreve:

- `report.html`: CSS, JS e SVG inline, sem CDN, claro e escuro via `prefers-color-scheme`, legível no celular (diagramas largos ganham rolagem própria e botão "ajustar").
- `diagrams/<id>.excalidraw`: um por diagrama (`architecture`, `file-graph`, `flow-*`, `flowchart-*`, `timeline`). Retângulos, elipses e losangos com texto vinculado (`containerId` + `boundElements`), setas com `startBinding`/`endBinding` apontando para as formas, e as formas listando a seta de volta. O botão "baixar .excalidraw" no HTML embute o mesmo JSON como `data:`, então o relatório sozinho já basta.

Seções: cabeçalho (título, provedor, base..head, autor, CI, itens de trabalho), Pedido × Entregue, mapa de mudanças (treemap + tabela de módulos), arquitetura (módulos e grafo de arquivos), sistemas tocados, fluxos, linha do tempo da fábrica, riscos e testes, arquivos com diff recolhível e filtro.

**Layout dos diagramas**: camadas determinísticas, sem biblioteca. Quebra de ciclos por DFS em ordem alfabética, camada pelo caminho mais longo, nós virtuais nas arestas longas (para a seta passar por uma vaga reservada em vez de atravessar caixas), ordenação por baricentro em 6 passadas com desempate pelo id, e arestas ortogonais com cantos arredondados. Arquitetura e grafo de arquivos vão da esquerda para a direita; fluxogramas de cima para baixo. Nós sem arestas vão para uma grade separada. Quando a mudança inteira está em um ou dois módulos (uma feature dentro de `src/`, por exemplo), a arquitetura aproxima e agrupa pelos dois diretórios abaixo do prefixo comum. Sequência: colunas espaçadas pelo tamanho da maior mensagem entre elas.

## Extraído × inferido

| Origem | Badge | Vem de |
|---|---|---|
| `extracted` | EXTRAÍDO | git, pelo `extract`. Determinístico. |
| `inferred` | INFERIDO (IA), borda tracejada | `narrative.json`, escrito por um agente |
| `provider` | PROVEDOR | CLI ou API do provedor |
| `factory` | FÁBRICA | arquivos do `--context` |

Fluxos de sequência, fluxogramas, resumo do que foi entregue, lacunas, riscos e evidência de testes são sempre inferidos. Mapa de mudanças, arquitetura, sistemas e lista de arquivos são sempre extraídos.

## Contrato da narrativa

`narrative.json` é escrito por um agente (Claude Code, Codex, Copilot, Pi…), nunca pela ferramenta. Esquema: [`schema/narrative.schema.json`](schema/narrative.schema.json). Exemplo: [`examples/narrative.example.json`](examples/narrative.example.json). Instruções para o agente: [`skill/SKILL.md`](skill/SKILL.md).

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

Card, intake e spec aparecem como "Pedido"; o diff é a "Entrega". As rodadas viram uma linha do tempo (também exportada como `.excalidraw`) com o resultado do gate e o veredito de cada revisor. Um exemplo está em [`examples/factory-job`](examples/factory-job). A [orca-software-factory](https://github.com/AndreLucasrs/orca-software-factory) grava exatamente esse formato.

## Testes

`npm test` (node:test, sem dependências) roda 85 testes.

- Extração em repositórios git criados em diretório temporário: rename com `oldPath`, deleção, binário, adição, bump de dependências (npm, pyproject, go.mod), rotas Express/FastAPI/Go, migration SQL e diff do Prisma, Dockerfile, compose, Terraform, k8s, CI dos cinco provedores (GitHub, GitLab, Azure, Bitbucket, Gitea), nomes de variáveis do `.env.example` sem valores, grafo de imports JS/TS/Python/Go, `--worktree` com arquivo não rastreado, base padrão pelo merge-base, remoção de credenciais do remote, determinismo.
- Parsers isolados: pom com propriedades, csproj, Cargo, Poetry, requirements, Gradle, regex de rotas (Express, Fastify, FastAPI, Flask, Spring, ASP.NET, Go, NestJS), rotas por arquivo, migrations em código, ORM, jobs de CI, parser de diff unificado, resolução de imports em monorepo.
- Provedores: detecção por URL (https, ssh, scp, Azure nas três formas, subgrupos do GitLab), mapeamento dos payloads de gh/glab/az/tea/Bitbucket com exec e fetch falsos, degradação sem CLI, sem branch ou sem credenciais, token do Bitbucket fora da saída.
- Narrativa: exemplo válido, erros de esquema e semânticos com mensagens claras, aviso de arquivo citado fora do diff.
- Diagramas: layout sem sobreposição e determinístico, ciclos roteados, Excalidraw válido (ids únicos, bindings resolvendo nos dois sentidos, texto com container que o lista), saída determinística, validador pegando documentos quebrados, escape de rótulos no SVG.
- Relatório: sem recurso externo (nenhum `<link>`, `<script src>`, `<img>`, e todo `http(s)` só em `<a>` de conteúdo), todas as seções, badges certos por seção, timeline da fábrica, escape de HTML vindo da narrativa, funcionamento sem narrativa e sem contexto, CLI com código 2 para narrativa inválida.
- Idiomas: todos com as mesmas chaves e placeholders.
- Rodado de ponta a ponta em um repositório real (21 arquivos, uma feature TypeScript) com narrativa escrita a partir do diff, e num diff de 5.000+ arquivos para ver se aguenta (aguenta; o HTML fica com ~5 MB).

## O que não foi testado

- Os `.excalidraw` foram validados contra a estrutura do esquema do Excalidraw (campos obrigatórios, bindings, containers), mas não foram abertos de forma automatizada no excalidraw.com nem no plugin do Orca.
- As CLIs reais `glab`, `tea` e `az repos pr` e a API do Bitbucket: só payloads simulados. O `gh` real rodou (sem PR para o branch, degradou como esperado).
- Largura de celular: conferida no Chrome headless a 500 px (o mínimo dele), não num aparelho a 390 px.
- Regex de rotas e migrations pega os padrões comuns em uma linha; rotas montadas dinamicamente, prefixos de router aninhados e decorators em várias linhas passam despercebidos.
- Grafo de imports não lê `tsconfig.paths` além de `@/` e `~/`, nem imports de Java, C#, Kotlin ou Rust.
- Grafos densos (dezenas de arestas entre arquivos) ficam legíveis com rolagem, mas carregados.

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
skill/SKILL.md
examples/                   narrativa e job da fábrica de exemplo
test/                       node:test
```

## Licença

MIT
