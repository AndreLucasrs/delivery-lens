# delivery-lens

[English](README.md) | Português · [npm](https://www.npmjs.com/package/delivery-lens) · [**Abrir no Orca**](https://orca.dev/plugins/andrelucasrs.delivery-lens?catalog=community) · [No Orca](#no-orca) · [CLI](#cli) · [No seu agente](#no-seu-agente) · [Casos de uso](#casos-de-uso) · [Referência](docs/reference.pt-BR.md)

**Veja o que um branch entregou, não só o diff.** Um `report.html` que funciona offline, com o pedido ao lado da entrega, a arquitetura, os fluxos e os riscos, e cada diagrama também como arquivo `.excalidraw`. Funciona com GitHub, GitLab, Azure DevOps, Bitbucket, Gitea ou git puro.

![Relatório do Delivery Lens com um diagrama de sequência](images/cover.png)

```mermaid
flowchart LR
    git[(git<br/>base..head)] --> extract[extract<br/>fatos]
    pr[metadados da PR<br/>opcional] -.-> extract
    extract --> render[render]
    agent[Agente escreve<br/>narrative.json<br/>opcional] -.-> render
    render --> html[report.html]
    render --> ex[diagramas<br/>.excalidraw]
```

| Seção | De onde vem |
|---|---|
| Pedido × entregue | card e spec, ao lado do diff |
| Mapa de mudanças, arquitetura, grafo de arquivos | extraído do git |
| Sistemas tocados: dependências, API, banco, infra, CI, config | extraído do git |
| Fluxos de sequência, fluxogramas, lacunas, riscos, testes | escrito por um agente, marcado como **IA** |
| Linha do tempo da fábrica: rodadas, gate, revisões | jobs da [shine-software-factory](https://github.com/AndreLucasrs/shine-software-factory) |

## No Orca

Instale o **Delivery Lens** pelo catálogo da comunidade ([Abrir no Orca](https://orca.dev/plugins/andrelucasrs.delivery-lens?catalog=community)), sem npm. Escolha uma worktree e clique em **Gerar relatório**: ele abre no navegador do Orca, e os diagramas abrem no editor de Excalidraw. **Pedir narrativa a um agente** acrescenta as seções de IA.

## CLI

```bash
npm install -g delivery-lens       # Node 22+
delivery-lens run --repo . --out-dir /tmp/review       # a base padrão é o merge-base com a main
open /tmp/review/report.html
```

Use `--lang` para pt, en, es, de, fr, zh ou ja. As instruções para o agente escrever a narrativa estão em [skills/delivery-lens/SKILL.md](skills/delivery-lens/SKILL.md).

## No seu agente

A mesma skill vem como plugin para cada agente. Instale a CLI antes (acima) e depois:

| Agente | Instalação |
|---|---|
| Claude Code | `/plugin marketplace add AndreLucasrs/delivery-lens` e depois `/plugin install delivery-lens@delivery-lens` |
| Codex | `codex plugin marketplace add AndreLucasrs/delivery-lens` e depois instale em `/plugins` |
| Gemini CLI | `gemini extensions install https://github.com/AndreLucasrs/delivery-lens` |
| Antigravity | `agy plugin install https://github.com/AndreLucasrs/delivery-lens` |
| Pi | `pi install npm:delivery-lens` |
| Cursor | marketplace do Cursor (em análise) |

![Instalando o plugin no Claude Code e no Antigravity](images/use-agents.png)

O OpenCode lê a skill da pasta de skills dele:

```bash
mkdir -p ~/.config/opencode/skills/delivery-lens
curl -fsSL https://raw.githubusercontent.com/AndreLucasrs/delivery-lens/main/skills/delivery-lens/SKILL.md \
  -o ~/.config/opencode/skills/delivery-lens/SKILL.md
```

## Casos de uso

**No Orca.** Escolha a worktree, defina base e head e clique em **Gerar relatório**. Ele abre no navegador do Orca; a narrativa escrita pelo seu agente aparece marcada como **IA**.

```text
Painel Delivery Lens (ícone de camadas) → factory-sandbox · main → base main, head factory/bug-truncate → Gerar relatório
```

![O painel do Delivery Lens ao lado do relatório que ele abriu no navegador do Orca](images/use-orca.pt-BR.jpg)

**Com o Claude Code.** Peça uma revisão. Seguindo o [skills/delivery-lens/SKILL.md](skills/delivery-lens/SKILL.md), o Claude roda `delivery-lens extract`, lê o diff, escreve o `narrative.json`, corrige o que o `validate` recusa e roda o `render`.

```text
Review branch factory/bug-truncate against main with the delivery-lens skill. Write the report to /tmp/review.
```

![Claude Code corrigindo um narrative.json recusado e gerando o relatório](images/use-claude-code.png)

**Com o Pi.** A mesma skill e o mesmo pedido, com qualquer modelo que o Pi alcance. Não precisa do Orca.

```bash
pi --skill caminho/da/skill --model <provedor/id>
```

O [docs/reference.pt-BR.md](docs/reference.pt-BR.md) traz os comandos, os provedores, o que é extraído, os contratos da narrativa e da fábrica e os testes. MIT.
