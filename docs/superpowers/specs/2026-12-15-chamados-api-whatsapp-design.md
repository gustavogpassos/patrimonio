# Chamados: API interna para o atendimento por WhatsApp

Afeta `apps/chamados` e `deploy/nginx/intranet.conf`. É uma das duas partes do canal WhatsApp; a outra é o sistema de atendimento, em `2026-12-15-whatsapp-atendimento-design.md`. Esta parte vem primeiro: o atendimento depende do contrato definido aqui.

## 1. Intenção

O sistema de chamados passa a ser um registro interno da TI: só a TI usa as telas e quem pede nunca faz login. Os pedidos chegam pelo WhatsApp, por um sistema de atendimento separado (o gerenciador), que precisa de uma API interna no chamados para listar setores, abrir chamados com fotos e consultar os chamados de um número. Na volta, o chamados avisa o gerenciador quando a TI muda o estado de um chamado do WhatsApp ou deixa um comentário para quem pediu.

## 2. Objetivos, não-objetivos e anti-objetivos

Objetivos:

- API interna, protegida por token, para o gerenciador: setores, criar chamado, anexar fotos, listar e consultar os chamados de um número.
- Chamados com fotos anexadas, visíveis para a TI na tela do chamado.
- Comentários internos por padrão; a TI marca o que vai para quem pediu.
- Aviso ao gerenciador quando o estado muda ou quando um comentário marcado é criado.
- Página de conexão do WhatsApp (QR code e estado) dentro do `/chamados`, só para a TI.

Não-objetivos:

- Upload de anexos pela tela da TI.
- Anexos que não sejam imagem.
- Comentário vindo do WhatsApp num chamado existente.

Anti-objetivos:

- Um comentário interno da TI chegar a quem pediu.
- Um número conseguir consultar chamados de outro número.
- A API interna ficar acessível pelo nginx, ou aceitar chamadas sem o token.

## 3. Restrições

- Os dois modos de banco do chamados continuam funcionando: SQLite (testes) e Postgres (intranet). Toda mudança de schema vale para os dois, no estilo atual (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`).
- Sem dependência nova.
- O token interno é `WHATSAPP_INTERNAL_TOKEN`, gerado no `deploy/.env` (ver a spec do atendimento).

## 4. Abordagens para os anexos

1. **Imagem no próprio Postgres (coluna binária), numa tabela `attachments`.** Entra no `pg_dump` que o `update.sh` já faz e não precisa de volume novo. Fotos do WhatsApp são comprimidas (centenas de KB). **Escolhida.**
2. **Arquivos num volume do Docker, com o caminho no banco.** O banco fica mais leve, mas o backup do `update.sh` não cobre o volume, e seria preciso acrescentar outro backup e outro volume ao `uninstall.sh`. Descartada.

## 5. Desenho

### 5.1 Autenticação das rotas internas

- Prefixo `/chamados/api/interno/whatsapp/`. O servidor trata essas rotas antes da checagem de `X-User-*` e exige `Authorization: Bearer <WHATSAPP_INTERNAL_TOKEN>`, comparado em tempo constante. Sem token, ou token errado: 401. Sem a variável configurada: as rotas respondem 503 e o resto do sistema funciona normal.
- nginx: `location ^~ /chamados/api/interno/ { return 404; }`, como o bloqueio das rotas internas do auth.
- O compose passa `WHATSAPP_INTERNAL_TOKEN` e `WHATSAPP_URL=http://whatsapp:8791` ao chamados.

### 5.2 Contrato da API interna

Todas as respostas em JSON. O telefone (`phone`) é o identificador que o gerenciador usa para a pessoa: dígitos do número, ou o JID bruto quando o número não pôde ser resolvido. O autor do chamado é gravado como `whatsapp:<phone>`.

`GET /chamados/api/interno/whatsapp/setores`

- Setores ativos da tabela `sectors` do chamados: `{ sectors: [{ id, name }] }`, em ordem alfabética.

`POST /chamados/api/interno/whatsapp/chamados`

- Corpo: `{ phone, contactName, sectorId, description }`.
- Cria o chamado com título tirado do começo da descrição (uns 60 caracteres, cortados numa palavra), prioridade `media`, estado `aberto`, autor `whatsapp:<phone>` e nome do autor igual a `contactName` ou, se vier vazio, ao `phone`.
- Valida setor e descrição como a rota de criação atual (setor ativo, descrição não vazia).
- Resposta 201: `{ id }`.

`POST /chamados/api/interno/whatsapp/chamados/:id/anexos?phone=<phone>`

- Corpo: os bytes da imagem, com `Content-Type` `image/jpeg`, `image/png` ou `image/webp`. Nome do arquivo opcional no cabeçalho `X-Filename`.
- Recusa (400) outros tipos e arquivos acima de 5 MB. Recusa (400) quando o chamado já tem 5 anexos.
- 404 se o chamado não existe ou o autor não é `whatsapp:<phone>`.
- Resposta 201: `{ id }`.

`GET /chamados/api/interno/whatsapp/chamados?phone=<phone>`

- Os chamados desse número que estão `aberto` ou `em_andamento`, mais os `resolvido` ou `cancelado` nos últimos 7 dias. No máximo 5, do mais novo para o mais antigo.
- Resposta: `{ tickets: [{ id, title, state, created_at }] }`.

`GET /chamados/api/interno/whatsapp/chamados/:id?phone=<phone>`

- 404 se o chamado não existe ou o autor não é `whatsapp:<phone>`.
- Resposta: `{ id, title, state, sector, created_at, comments: [{ body, created_at }] }`, com só os 3 últimos comentários marcados como visíveis para quem pediu. Comentários internos nunca aparecem aqui.

### 5.3 Anexos

- Tabela `attachments`: id, ticket_id, filename, content_type, size, data (binário: `BYTEA` no Postgres, `BLOB` no SQLite), created_at.
- Tela da TI: o detalhe do chamado mostra as miniaturas; clicar abre a imagem.
- Rota para a tela: `GET /chamados/api/tickets/:id/anexos/:anexoId`, com a mesma regra de acesso do chamado (`chamados-atender`, ou o autor), devolvendo os bytes com o `Content-Type` gravado.
- A listagem de chamados não carrega os bytes: o detalhe traz só `{ id, filename, content_type, size }` de cada anexo.

### 5.4 Comentários internos

- A tabela `comments` ganha `visible_to_author` (booleano, padrão falso), nos dois bancos.
- A rota `POST /chamados/api/tickets/:id/comments` aceita `visibleToAuthor` (booleano, opcional) e grava.
- Em chamados cujo autor começa com `whatsapp:`, a caixa de comentário mostra a opção "Enviar para quem abriu (WhatsApp)", desmarcada por padrão. Os comentários enviados aparecem marcados como tal na lista.

### 5.5 Avisos ao gerenciador

Quando um chamado cujo autor começa com `whatsapp:`:

- muda de estado pela rota existente (`PATCH /api/tickets/:id`), para qualquer outro estado; ou
- recebe um comentário com `visibleToAuthor` verdadeiro,

o chamados envia `POST <WHATSAPP_URL>/whatsapp/api/interno/avisos` com o token Bearer e o corpo `{ phone, ticketId, title, state, comment }` (`comment` só no caso de comentário marcado, senão `null`). É disparar e esquecer: a resposta da rota da TI não espera o aviso, e uma falha só vai para o log.

### 5.6 Página de conexão do WhatsApp

- Página nova "WhatsApp" no `/chamados`, visível só para `chamados-atender`, no mesmo menu de Setores.
- Mostra o estado da conexão e, quando desconectado, o QR code. Consulta periodicamente enquanto está aberta. Tem um botão para desconectar o número.
- O backend do chamados repassa para o gerenciador, com o token: `GET <WHATSAPP_URL>/whatsapp/api/interno/conexao` e `POST <WHATSAPP_URL>/whatsapp/api/interno/conexao/desconectar` (contrato na spec do atendimento). As rotas do chamados para a tela ficam em `/chamados/api/whatsapp/conexao`, exigindo `chamados-atender`.

### 5.7 Exibição

A lista e o quadro mostram os chamados do WhatsApp com o nome e o número do autor.

## 6. Decidido pelo usuário

- O sistema de chamados é um registro interno da TI; quem pede não faz login.
- O autor do chamado é o número do WhatsApp, mais o nome do contato quando houver.
- A TI usa comentários como notas internas, então só vai para o WhatsApp o que for marcado.
- Fotos enviadas pelo WhatsApp são anexadas ao chamado.
- Quem pede pode consultar o estado e os últimos comentários dos próprios chamados.
- Spec e plano separados por produto: esta API e o sistema de atendimento.

## 7. Decisões tomadas neste desenho (conferir)

- Imagens guardadas no Postgres, para entrarem no backup existente.
- Limite de 5 MB por imagem e 5 anexos por chamado; só JPEG, PNG e WebP.
- A consulta mostra até 5 chamados (abertos, mais os fechados nos últimos 7 dias) e os 3 últimos comentários visíveis.
- Título tirado do começo da descrição; prioridade `media`.
- A lista de setores é a tabela `sectors` do chamados, não os `setores` do auth.
- Aviso em toda mudança de estado, não só na resolução.
- Sem upload de anexos pela tela da TI.

## 8. Fica a cargo de quem construir

- Layout das miniaturas e da página de conexão.
- Intervalo de consulta da página de conexão.
- Testes: as rotas internas (token, validação, isolamento por número, filtro de comentários internos) e o disparo dos avisos, no estilo de `apps/chamados/src/server/*.test.ts`.
