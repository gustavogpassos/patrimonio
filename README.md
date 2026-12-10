# Intranet

O patrimônio fica em [`apps/patrimonio`](apps/patrimonio). O desenho fechado está em [`docs/intranet.md`](docs/intranet.md). O plano de implementação está em [`docs/superpowers/plans/2026-11-27-intranet.md`](docs/superpowers/plans/2026-11-27-intranet.md).

Para desenvolver o patrimônio:

```bash
cd apps/patrimonio
bun install
bun run dev
```

Para instalar a intranet numa máquina Linux (o script oferece instalar o Docker se faltar):

```bash
curl -fsSL https://raw.githubusercontent.com/gustavogpassos/patrimonio/main/install.sh | sudo bash
```

Para atualizar, `sudo ./install.sh` dentro da instalação (`/opt/intranet`). Quem tem o patrimônio avulso instalado migra seguindo "Migrar uma instalação avulsa do patrimônio" em [`docs/intranet.md`](docs/intranet.md).
