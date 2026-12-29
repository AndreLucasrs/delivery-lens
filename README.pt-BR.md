# delivery-lens

[English](README.md) | Português · [**Abrir no Orca**](https://orca.dev/plugins/andrelucasrs.delivery-lens?catalog=community) · [No Orca](#no-orca) · [CLI](#cli) · [Referência](docs/reference.pt-BR.md)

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

![O painel do Delivery Lens ao lado de um relatório](images/screenshot-panel.png)

## CLI

```bash
npm install -g github:AndreLucasrs/delivery-lens       # Node 22+
delivery-lens run --repo . --out-dir /tmp/review       # a base padrão é o merge-base com a main
open /tmp/review/report.html
```

Use `--lang` para pt, en, es, de, fr, zh ou ja. As instruções para o agente escrever a narrativa estão em [skill/SKILL.md](skill/SKILL.md).

O [docs/reference.pt-BR.md](docs/reference.pt-BR.md) traz os comandos, os provedores, o que é extraído, os contratos da narrativa e da fábrica e os testes. MIT.
