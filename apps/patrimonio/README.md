# Patrimônio

Controle de equipamentos de informática: setores, categorias, movimentações e manutenções.

Um processo Bun serve a interface e a API, em `/patrimonio/`, dentro da intranet. O banco é o database `patrimonio` do Postgres da intranet.

## Instalação

O patrimônio sobe com a intranet: veja a seção Operação em [`docs/intranet.md`](../../docs/intranet.md). A instalação avulsa (systemd, porta 8787, SQLite) acabou. Quem tem uma migra os dados seguindo "Migrar uma instalação avulsa do patrimônio" no mesmo documento.

Uma mudança de banco entra como um arquivo novo em `src/db/migrations-pg/` (Postgres) e, enquanto o modo SQLite existir, em `src/db/migrations/`, registrado em `src/db/migrate.ts`. Migração já aplicada não é editada nem executada de novo.

## Desenvolvimento

Requisito: [Bun](https://bun.sh) 1.1+. Na pasta `apps/patrimonio`:

```bash
bun install
bun run dev
```

- Interface: http://127.0.0.1:5173 (Vite, com proxy de `/api`)
- API: http://127.0.0.1:8787

## Dados

- Banco: database `patrimonio` no Postgres da intranet; `deploy/update.sh` guarda um `pg_dump` antes de cada atualização.
- Backup e restauração: botões no rodapé da barra lateral

## Testes

```bash
bun test
```
