# Intranet

Desenho fechado em 27 de novembro de 2026. O repositório atual passa a ser a intranet. O nome no GitHub muda depois. Até lá, a URL continua `github.com/gustavogpassos/patrimonio`.

## O que é

Uma instituição, na rede interna. Quatro sistemas na primeira entrega, cada um no seu processo, com um login só:

- Auth: serviço próprio em `apps/auth`. Contas, setores, senha, sessão e a tela inicial com as aplicações. Desenho em `docs/superpowers/specs/2026-12-08-auth-design.md`.
- Patrimônio: o sistema que já existe, em `apps/patrimonio`.
- Wiki: sistema próprio em `apps/wiki`, desenho em `docs/superpowers/specs/2026-12-05-wiki.md`.
- Chamados: sistema novo, fila curta, repositório deste mesmo monorepo em `apps/chamados`.

Contratos entram depois, no prefixo `/contratos`. Não fazem parte desta entrega.

## Árvore do repositório

```
install.sh                      wrapper da URL histórica; executa apps/patrimonio/install.sh
apps/patrimonio/                sistema de patrimônio (Bun, React, prefixo /patrimonio)
apps/chamados/                  sistema de chamados (Bun, React, prefixo /chamados)
apps/wiki/                      wiki (Bun, React, prefixo /wiki)
deploy/compose.yml              Compose da intranet
deploy/nginx/intranet.conf
deploy/setup.sh
deploy/update.sh
deploy/.env.example
apps/auth/                       serviço de login (Bun, prefixo /auth)
docs/intranet.md                este desenho
docs/superpowers/plans/2026-11-27-intranet.md
```

Segredos, IP, `.env` e bancos não entram no Git. O `.gitignore` da raiz já ignora `.env`, `.env.*` (exceto `.env.example`), `data` e `*.db`.

## Acesso

HTTP na rede interna. Sem DNS no servidor. Sem TLS nesta entrega. A senha circula em claro nessa rede.

O nginx é a única porta publicada. O Postgres não tem porta no host. Os containers se falam pela rede `intranet` do Compose.

| URL | Sistema |
| --- | --- |
| `http://IP/` | tela inicial com as aplicações (serviço auth) |
| `http://IP/auth/` | login, troca de senha e Administração |
| `http://IP/patrimonio/` | patrimônio |
| `http://IP/chamados/` | chamados |
| `http://IP/wiki/` | wiki |

O nginx encaminha o prefixo inteiro, sem cortá-lo. Quem monta link, rota e cookie é o sistema.

- Patrimônio: `basename` `/patrimonio` no React Router, `base` `/patrimonio/` no Vite, API em `/patrimonio/api`.
- Chamados: o mesmo, com `/chamados`.
- Auth: prefixo `/auth`, na porta 8790. O nginx não protege esse prefixo.
- Wiki: o mesmo, com `/wiki`. Os detalhes estão na spec da wiki.

Os três sistemas não têm login próprio nem cookie próprio. Há um cookie só, `intranet_session`, emitido pelo auth. A cada requisição ao `/patrimonio/`, `/chamados/` ou `/wiki/`, o nginx pergunta ao auth (`auth_request`) e repassa a identidade ao sistema nos cabeçalhos `X-User-Id`, `X-User-Login`, `X-User-Name` e `X-User-Groups`. Cabeçalhos `X-User-*` enviados pelo cliente são sempre sobrescritos. Sem sessão válida, quem pede uma página recebe 302 para `/auth/entrar?next=...` e quem chama `/api/` recebe 401.

Os sistemas confiam nesses cabeçalhos porque só o nginx e os outros containers da rede `intranet` os alcançam. `/auth/api/check` e `/auth/api/interno/` respondem 404 pelo lado de fora.

## Identidade

Contas vivem no serviço auth, no database `auth`. Não há servidor de e-mail e não há Active Directory. Quem esquece a senha recebe outra definida pelo administrador, e a pessoa troca no primeiro acesso.

### Administração

Em `http://IP/auth/admin` (quem tem `is_admin`) o administrador cria, desativa e reativa usuários, define setor e papel (`leitor` ou `editor`), redefine senhas e encerra sessões. O primeiro administrador, login `admin`, nasce quando o serviço sobe com a tabela `users` vazia, com a senha de `AUTH_ADMIN_PASSWORD`.

`AUTH_ADMIN_PASSWORD` só é usada nesse primeiro boot (quando não há usuários) e pode ser removida do `.env` depois.

### Regras por setor

Cada pessoa tem um setor e um papel. Dessa dupla saem os grupos, e dos grupos saem as aplicações que aparecem na tela inicial e no seletor da barra de topo. A regra mora num lugar só: [`apps/auth/src/server/groups.ts`](../apps/auth/src/server/groups.ts). Em resumo: todo setor lê a wiki Home, o próprio espaço e abre chamados; editor edita o espaço do setor; TI lê todos os espaços, abre o Patrimônio e atende chamados. Mudar setor ou papel vale na próxima requisição.

### Sessão

- Uma hora sem uso encerra a sessão (ociosidade). Dez horas após o login encerram de qualquer forma.
- Cada requisição que passa pelo nginx conta como uso. Nenhum sistema consulta a API em segundo plano.
- Cinco senhas erradas bloqueiam o login por 15 minutos.
- Trocar a senha encerra as outras sessões da pessoa.
- Sair, em qualquer sistema, apaga a sessão no auth e vale para os três.

### Membros de espaço na wiki

Acesso extra a um espaço, por pessoa, é da wiki e não do auth: a wiki root adiciona membros (leitura ou edição) na tela de espaços. O seletor de pessoas lê o diretório do auth por `GET http://auth:8790/auth/api/interno/diretorio`, rota interna.

## Wiki

Sistema próprio em `apps/wiki`, database `wiki` no Postgres interno, identidade vinda dos cabeçalhos do nginx. O desenho completo (espaços, papéis, rotas) está em `docs/superpowers/specs/2026-12-05-wiki.md`.

## Patrimônio

Continua o domínio atual: setores, categorias, equipamentos, movimentações e manutenções. A interface segue em português.

Dois modos de banco:

- Sem `DATABASE_URL`: SQLite em `data/patrimonio.db`, que é o que o `install.sh` avulso sobe.
- Com `DATABASE_URL`: Postgres, database `patrimonio`, que é o modo da intranet.

Quem tem o grupo `patrimonio` usa o que o sistema já faz hoje. Não há tabela local de papéis.

Importação, uma vez, do SQLite para o Postgres:

1. O schema do Postgres vem das migrações.
2. O comando lê o `patrimonio.db` indicado.
3. Recusa se o Postgres já tiver equipamento.
4. Copia categorias, setores, equipamentos, movimentações e manutenções com os mesmos ids.
5. As contagens dos dois lados precisam bater.
6. O SQLite não é apagado.
7. Antes, uma cópia do arquivo, no mesmo hábito das cinco cópias do `install.sh`.
8. Instalação sem arquivo sobe vazia, só com as categorias iniciais.

## Chamados

Sistema novo em `apps/chamados`, Bun e React, database `chamados`.

Lista e quadro. Cada chamado tem título, descrição, estado (`aberto`, `em_andamento`, `resolvido`, `cancelado`), prioridade, responsável, autor e comentários.

- Grupo `chamados`: abre chamado e acompanha os próprios.
- Grupo `chamados-atender`: vê a fila e muda estado e responsável.

Fora desta entrega: e-mail, cliente externo, SLA e base de conhecimento. A base de conhecimento é a wiki.

## Operação

Um Docker Compose na máquina da intranet. Imagens com tag fixa no repositório, nunca `latest`.

`deploy/setup.sh` pergunta o IP da rede e a senha do administrador do auth (`AUTH_ADMIN_PASSWORD`, mínimo de 8 caracteres). A senha de cada database e o `SESSION_SECRET` (usado entre patrimônio e chamados) são gerados e gravados em `deploy/.env`, modo `600`. O endereço do banco, dentro da rede, é o hostname `postgres`.

Um volume de Postgres de desenvolvimento já existente não tem o database `auth`, porque `deploy/postgres/init.sh` só roda na criação do volume. Recrie o volume ou crie o usuário e o database à mão, com a mesma senha de `AUTH_DB_PASSWORD`:

```sql
CREATE USER auth WITH PASSWORD '<AUTH_DB_PASSWORD>';
CREATE DATABASE auth OWNER auth;
```

`deploy/update.sh` faz `git pull` na raiz, `pg_dump` de cada database (ficam as cinco cópias mais recentes em `deploy/backups/`), sobe de novo e aplica as migrações pendentes. O `.env` e o volume do Postgres permanecem. Se a migração falha, o script para e indica o dump. Não restaura sozinho.

Ordem de subida: Postgres, auth, patrimônio, wiki e chamados, nginx. Cada serviço tem healthcheck na rota `/api/health` do seu prefixo.

Quando o repositório for renomeado, atualizar `REPO_URL` nos dois `install.sh` e a URL do `curl` no README de `apps/patrimonio`.

## Fora desta entrega

DNS na rede, TLS, e-mail, portal próprio, fork do Peppermint, cópia dos dumps para outra máquina, e contratos.
