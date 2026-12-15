# Chamados: API interna para o WhatsApp — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Objetivo:** Dar ao chamados uma API interna, protegida por token, para o gerenciador do WhatsApp abrir chamados com fotos e consultar os chamados de um número. Também entram: comentários internos por padrão, avisos de volta ao gerenciador e a página de conexão do WhatsApp.

**Arquitetura:** Um módulo `src/server/interno.ts` trata o prefixo `/api/interno/whatsapp/` antes da checagem de `X-User-*`. As mudanças de banco seguem o padrão atual, que atende SQLite e Postgres no mesmo arquivo. As imagens ficam numa tabela `attachments`, em coluna binária. Os avisos são um `fetch` sem `await` para o gerenciador.

**Stack:** Bun 1.4 (`Bun.serve`, `Bun.SQL`, `bun:sqlite`, `bun:test`), TypeScript, React 19 + Vite 8 + Tailwind 4, nginx 1.28, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-12-15-chamados-api-whatsapp-design.md`

Caminhos relativos à raiz do checkout na branch `feat/whatsapp`. Comandos do app rodam em `apps/chamados`; os testes de deploy rodam na raiz.

## Restrições globais

- Sem dependência nova.
- Toda mudança de schema vale para SQLite (`SQLITE_SCHEMA` + `ensureColumns` em `sqlite.ts`) e Postgres (`POSTGRES_SCHEMA` / `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`).
- Textos da interface e mensagens de erro em português; identificadores em inglês, exceto os nomes já fixados pela spec (`interno`, `setores`, `chamados`, `anexos`, `conexao`, `avisos`).
- Autor de chamado do WhatsApp: `whatsapp:<phone>`. `phone` é texto opaco (dígitos ou JID bruto) e, na query string, vem codificado em URL.
- Token: `WHATSAPP_INTERNAL_TOKEN`, no cabeçalho `Authorization: Bearer <token>`, comparado em tempo constante. Variável ausente ou vazia faz as rotas internas responderem 503.
- Gerenciador: `WHATSAPP_URL` (no compose, `http://whatsapp:8791`).
- Anexos: só `image/jpeg`, `image/png` e `image/webp`; até 5 MB (5 * 1024 * 1024 bytes) cada; até 5 por chamado.
- Consulta: chamados `aberto` ou `em_andamento`, mais `resolvido` ou `cancelado` nos últimos 7 dias; no máximo 5, do mais novo para o mais antigo; os 3 últimos comentários com `visible_to_author`.
- Título: começo da descrição, no máximo 60 caracteres, cortado numa palavra. Prioridade `media`, estado `aberto`.

## Foco de revisão

- Container sem `WHATSAPP_INTERNAL_TOKEN`: as rotas internas respondem 503 e nunca ficam abertas sem token. Teste na Task 1.
- `phone` de outro número na consulta ou no anexo: 404, sem dizer se o chamado existe. Teste nas Tasks 3 e 4.
- Comentário interno nunca aparece na consulta nem no aviso. Teste nas Tasks 3 e 5.
- Gerenciador fora do ar: a mudança de estado e o comentário da TI continuam respondendo normalmente. Teste na Task 5.
- Descrição longa, com quebras de linha ou sem espaços: o título continua legível e com no máximo 60 caracteres. Teste na Task 1.

## Decisões deste plano

- "Fechados nos últimos 7 dias" precisa saber quando o estado mudou. A tabela `tickets` ganha `state_changed_at` (texto ISO), gravado pelo `updateTicket` quando o estado muda. Chamados antigos têm o campo nulo, e aí vale o `created_at`.
- Os testes de servidor do chamados sobem o processo com SQLite (padrão atual). Os helpers que hoje vivem dentro de `tickets.test.ts` passam para `src/server/test-helpers.ts`, para o teste novo reaproveitar.

## Estrutura de arquivos

| Arquivo | Responsabilidade |
| --- | --- |
| `apps/chamados/src/lib/whatsapp.ts` (novo) | prefixo do autor, extração do telefone, título a partir da descrição; usado pelo servidor e pela tela |
| `apps/chamados/src/server/interno.ts` (novo) | rotas `/api/interno/whatsapp/*` e checagem do token |
| `apps/chamados/src/server/db/attachments.ts` (novo) | gravar, contar, ler e listar metadados de anexos |
| `apps/chamados/src/server/whatsapp-notify.ts` (novo) | aviso ao gerenciador, disparar e esquecer |
| `apps/chamados/src/server/test-helpers.ts` (novo) | `freePort`, `waitForStdout`, `authHeaders`, `startChamados` |
| `apps/chamados/src/server/interno.test.ts` (novo) | testes das rotas internas, anexos e avisos |
| `apps/chamados/src/WhatsappPage.tsx` (novo) | página de conexão |
| `apps/chamados/src/server/db/schema.ts`, `sqlite.ts`, `tickets.ts` | colunas novas, tabela `attachments`, consultas por autor |
| `apps/chamados/src/server/index.ts` | despacho das rotas internas, anexos, conexão e avisos |
| `apps/chamados/src/App.tsx`, `src/lib/api.ts` | comentário visível, miniaturas, autor do WhatsApp, rota e link da página |
| `deploy/compose.yml`, `deploy/nginx/intranet.conf`, `deploy/compose.test.sh` | variáveis do chamados e bloqueio do prefixo interno |

---

### Task 1: Rotas internas com token, setores e criação de chamado

**Arquivos:**
- Criar: `apps/chamados/src/lib/whatsapp.ts`, `apps/chamados/src/lib/whatsapp.test.ts`, `apps/chamados/src/server/interno.ts`, `apps/chamados/src/server/test-helpers.ts`, `apps/chamados/src/server/interno.test.ts`
- Modificar: `apps/chamados/src/server/index.ts` (no `fetch` do `Bun.serve`, antes de `actorFromHeaders`), `apps/chamados/src/server/tickets.test.ts` (importar os helpers), `deploy/compose.yml` (serviço `chamados`), `deploy/nginx/intranet.conf`, `deploy/compose.test.sh:241`

**Interfaces:**
- Produz, em `src/lib/whatsapp.ts`:
  - `WHATSAPP_AUTHOR_PREFIX = 'whatsapp:'`
  - `whatsappPhone(author: string): string | null`, que devolve o que vem depois do prefixo, ou `null`
  - `titleFromDescription(description: string): string`
- Produz, em `src/server/interno.ts`:
  - `tokenMatches(header: string | null, expected: string | undefined): boolean`
  - `handleInterno(req: Request, url: URL): Promise<Response>`, onde `url.pathname` já vem sem o `/chamados`
- Produz, em `src/server/test-helpers.ts`:
  - `freePort(): Promise<number>`
  - `waitForStdout(stream, needle: string, timeoutMs: number): Promise<boolean>`
  - `authHeaders(groups: string[], id: string, name?: string): Record<string, string>`
  - `startChamados(env: Record<string, string>): Promise<{ port: number; base: string; stop(): Promise<void> }>`, que sobe `bun src/server/index.ts` com SQLite temporário em `data/test-tmp`, sem `DATABASE_URL`; `base` é `http://127.0.0.1:<port>/chamados`
- Consome: `createTicket`, `getSector`, `listSectors` existentes.

- [ ] **Step 1: Testes unitários de `titleFromDescription`** em `src/lib/whatsapp.test.ts`

```ts
test('short description is the title', () =>
  expect(titleFromDescription('Impressora não liga')).toBe('Impressora não liga'))
test('collapses whitespace and newlines', () =>
  expect(titleFromDescription('  Sem\n\nrede   no  ramal ')).toBe('Sem rede no ramal'))
test('cuts at a word, max 60 chars, with ellipsis', () => {
  const t = titleFromDescription('O computador da recepção do pronto atendimento reinicia sozinho várias vezes por dia')
  expect(t).toBe('O computador da recepção do pronto atendimento reinicia…')
  expect(t.length).toBeLessThanOrEqual(60)
})
test('no spaces: hard cut', () =>
  expect(titleFromDescription('x'.repeat(80))).toBe('x'.repeat(59) + '…'))
test('whatsappPhone', () => {
  expect(whatsappPhone('whatsapp:5511999998888')).toBe('5511999998888')
  expect(whatsappPhone('ana')).toBeNull()
})
```

- [ ] **Step 2: Rodar e ver falhar.** `bun test src/lib/whatsapp.test.ts`. Esperado: FAIL (módulo não existe).

- [ ] **Step 3: Implementar `src/lib/whatsapp.ts`.** O título junta espaços e quebras num espaço só e apara as pontas. Se passar de 60, corta no último espaço até a posição 59 e acrescenta `…` (sem espaço, corta em 59).

- [ ] **Step 4: Rodar e ver passar.** Mesmo comando. Esperado: PASS.

- [ ] **Step 5: Extrair os helpers de teste.** Mover `freePort`, `waitForStdout` e `authHeaders` de `tickets.test.ts` para `test-helpers.ts` e acrescentar `startChamados`. `tickets.test.ts` passa a importar de lá. Rodar `bun test src/server/tickets.test.ts`. Esperado: PASS, com o mesmo número de testes de antes.

- [ ] **Step 6: Testes das rotas internas** em `src/server/interno.test.ts`. Um `describe` sobe o chamados com `WHATSAPP_INTERNAL_TOKEN: 'tok-test'` e semeia os setores `TI` (ativo) e `Arquivo` (inativo) pela rota `/api/sectors`, como em `tickets.test.ts`. Um segundo `describe` sobe sem a variável.

```ts
const bearer = { Authorization: 'Bearer tok-test' }
test('without token: 401; wrong token: 401', async () => {
  expect((await fetch(`${base}/api/interno/whatsapp/setores`)).status).toBe(401)
  expect((await fetch(`${base}/api/interno/whatsapp/setores`, { headers: { Authorization: 'Bearer x' } })).status).toBe(401)
})
test('forged X-User-* headers do not open internal routes', async () => {
  const res = await fetch(`${base}/api/interno/whatsapp/setores`, { headers: authHeaders(['chamados', 'chamados-atender'], 'carla') })
  expect(res.status).toBe(401)
})
test('setores lists only active sectors, by name', async () => {
  const body = await (await fetch(`${base}/api/interno/whatsapp/setores`, { headers: bearer })).json()
  expect(body).toEqual({ sectors: [{ id: expect.any(Number), name: 'TI' }] })
})
test('creates a WhatsApp ticket', async () => {
  const res = await fetch(`${base}/api/interno/whatsapp/chamados`, {
    method: 'POST', headers: { ...bearer, 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '5511999998888', contactName: 'Maria', sectorId: tiId, description: 'Impressora não liga' }),
  })
  expect(res.status).toBe(201)
  const { id } = await res.json()
  const list = await (await fetch(`${base}/api/tickets`, { headers: authHeaders(['chamados', 'chamados-atender'], 'carla') })).json()
  const t = list.tickets.find((x: { id: number }) => x.id === id)
  expect(t).toMatchObject({ title: 'Impressora não liga', priority: 'media', state: 'aberto', author: 'whatsapp:5511999998888', authorName: 'Maria', sector: 'TI' })
})
test('empty contactName falls back to phone', /* authorName === '5511999998888' */)
test('inactive sector, missing description or missing phone: 400', /* three requests, each 400 */)
// second describe, server without WHATSAPP_INTERNAL_TOKEN:
test('internal routes answer 503 when the token is not configured', /* GET setores with any Bearer -> 503 */)
```

- [ ] **Step 7: Rodar e ver falhar.** `bun test src/server/interno.test.ts`. Esperado: FAIL (as rotas devolvem 401 do `actorFromHeaders` ou 404).

- [ ] **Step 8: Implementar `interno.ts` e o despacho.**
  - Em `index.ts`, logo depois do health: se `stripped.startsWith('/api/interno/')`, devolver `handleInterno(req, url)`.
  - `tokenMatches` compara os sha256 dos dois valores com `timingSafeEqual`. Com `expected` vazio, devolve `false`.
  - O 503 sai antes da checagem do token.
  - Validação: `phone` é texto de 1 a 64 caracteres depois de aparado. `contactName` é opcional, até 100 caracteres. `sectorId` é inteiro de um setor ativo. `description` não pode ser vazia. Mensagens como as da rota de criação atual.
  - Criação via `createTicket` com `MaintenanceFields` todos nulos, como a rota atual faz sem patrimônio.

- [ ] **Step 9: Rodar e ver passar.** `bun test`. Esperado: PASS em tudo.

- [ ] **Step 10: Deploy.**
  - `compose.yml`, serviço `chamados`: `WHATSAPP_INTERNAL_TOKEN: ${WHATSAPP_INTERNAL_TOKEN:-}`.
  - `intranet.conf`: `location ^~ /chamados/api/interno/ { return 404; }` antes de `location /chamados/`.
  - `compose.test.sh:241`: acrescentar `'^~ /chamados/api/interno/'` à lista do laço.
  - Rodar `bash deploy/compose.test.sh` na raiz. Esperado: termina sem `FAIL`.

- [ ] **Step 11: Commit.**

```bash
git add apps/chamados/src deploy/compose.yml deploy/nginx/intranet.conf deploy/compose.test.sh
git commit -m "feat(chamados): internal WhatsApp API for sectors and ticket creation"
```

### Task 2: Comentários internos por padrão e autor do WhatsApp na tela

**Arquivos:**
- Modificar: `apps/chamados/src/server/db/schema.ts`, `apps/chamados/src/server/db/sqlite.ts` (`configure`), `apps/chamados/src/server/db/tickets.ts` (`CommentRow`, `mapComment`, as consultas de comentários, `addComment`), `apps/chamados/src/server/index.ts` (rota de comentário), `apps/chamados/src/lib/api.ts`, `apps/chamados/src/App.tsx` (`TicketDetail`, lista e quadro)
- Testar: `apps/chamados/src/server/interno.test.ts`

**Interfaces:**
- Produz: coluna `comments.visible_to_author` (`INTEGER NOT NULL DEFAULT 0` no SQLite, `BOOLEAN NOT NULL DEFAULT false` no Postgres). `CommentRow.visibleToAuthor: boolean`. `addComment(ticketId, author, authorName, body, visibleToAuthor = false): Promise<CommentRow | null>`. Corpo da rota de comentário: `{ body: string; visibleToAuthor?: boolean }`. `Comment.visibleToAuthor` em `api.ts`. `api.addComment(id, body, visibleToAuthor?)`.
- Consome: `whatsappPhone` (Task 1).

- [ ] **Step 1: Teste.** Em `interno.test.ts`, num chamado do WhatsApp criado pela rota interna, a TI (`carla`, com `chamados-atender`) comenta duas vezes: uma sem o campo e uma com `visibleToAuthor: true`. Depois `GET /api/tickets` e checar `comments.map(c => c.visibleToAuthor)` igual a `[false, true]`. Um terceiro POST com `visibleToAuthor: 'sim'` responde 400.

- [ ] **Step 2: Rodar e ver falhar.** `bun test src/server/interno.test.ts`. Esperado: FAIL (`visibleToAuthor` indefinido).

- [ ] **Step 3: Implementar** a coluna nos dois schemas e em `ensureColumns(connection, 'comments', ...)`. Ler e gravar o campo em todas as consultas de comentários. Validar o booleano na rota.

- [ ] **Step 4: Rodar e ver passar.** `bun test`. Esperado: PASS.

- [ ] **Step 5: Tela.**
  - Em `TicketDetail`, quando `whatsappPhone(ticket.author)` não é nulo, mostrar abaixo da caixa de comentário um checkbox "Enviar para quem abriu (WhatsApp)", desmarcado e zerado depois de cada envio.
  - Na lista de comentários, os que têm `visibleToAuthor` mostram "· enviado pelo WhatsApp" na linha do autor.
  - Na lista, no quadro e no detalhe, o autor de chamado do WhatsApp aparece como `<authorName> · <telefone>`.
  - Rodar `bun run build`. Esperado: termina sem erro de tipo.

- [ ] **Step 6: Commit.**

```bash
git add apps/chamados/src
git commit -m "feat(chamados): internal comments by default, opt-in for the WhatsApp requester"
```

### Task 3: Consulta de chamados por número

**Arquivos:**
- Modificar: `apps/chamados/src/server/db/schema.ts`, `apps/chamados/src/server/db/sqlite.ts`, `apps/chamados/src/server/db/tickets.ts` (`updateTicket` e funções novas), `apps/chamados/src/server/interno.ts`
- Testar: `apps/chamados/src/server/interno.test.ts`

**Interfaces:**
- Produz: coluna `tickets.state_changed_at TEXT`, gravada por `updateTicket` quando o estado muda.
- Produz `listRecentTicketsByAuthor(author: string, now: Date): Promise<{ id: number; title: string; state: TicketState; created_at: string }[]>`, com a regra da consulta das restrições globais (fechado conta pela data de `state_changed_at ?? created_at`).
- Produz `getTicketForAuthor(id: number, author: string): Promise<{ id: number; title: string; state: TicketState; sector: string | null; created_at: string; comments: { body: string; created_at: string }[] } | null>`, com os 3 últimos comentários visíveis em ordem cronológica.
- Produz as rotas `GET /api/interno/whatsapp/chamados?phone=` (resposta `{ tickets }`) e `GET /api/interno/whatsapp/chamados/:id?phone=`.

- [ ] **Step 1: Testes** num número próprio, `5511900000001`:

```ts
test('lists open tickets plus recently closed, max 5, newest first', async () => {
  // creates 7 tickets for the number; TI sets #1 to cancelado (state_changed_at = now)
  // expected: 5 items, ids in descending order, all from this number
})
test('closed more than 7 days ago is not listed', async () => {
  // creates a ticket, resolves it, and sets state_changed_at back 8 days
  // straight in the SQLite file (CHAMADOS_DB) with bun:sqlite; expect it absent
})
test('other numbers tickets are not listed', /* phone=5511900000002 -> tickets: [] */)
test('detail shows only the last 3 visible comments, oldest first', async () => {
  // 4 visible comments c1..c4 and 1 internal comment "interno"
  // expect comments.map(c => c.body) toEqual ['c2', 'c3', 'c4']
})
test('detail with another phone is 404', /* same id, phone=5511900000002 -> 404 */)
test('missing phone is 400', /* GET .../chamados without phone -> 400 */)
```

- [ ] **Step 2: Rodar e ver falhar.** `bun test src/server/interno.test.ts`. Esperado: FAIL (404 nas rotas novas).

- [ ] **Step 3: Implementar** a coluna, as duas funções (SQLite e Postgres) e as duas rotas. O autor é sempre `WHATSAPP_AUTHOR_PREFIX + phone`.

- [ ] **Step 4: Rodar e ver passar.** `bun test`. Esperado: PASS.

- [ ] **Step 5: Commit.**

```bash
git add apps/chamados/src
git commit -m "feat(chamados): WhatsApp ticket lookup by phone"
```

### Task 4: Anexos de imagem

**Arquivos:**
- Criar: `apps/chamados/src/server/db/attachments.ts`
- Modificar: `apps/chamados/src/server/db/schema.ts` (tabela nos dois schemas), `apps/chamados/src/server/db/tickets.ts` (`listTickets` traz os metadados), `apps/chamados/src/server/interno.ts`, `apps/chamados/src/server/index.ts`, `apps/chamados/src/lib/api.ts`, `apps/chamados/src/App.tsx` (`TicketDetail`)
- Testar: `apps/chamados/src/server/interno.test.ts`

**Interfaces:**
- Produz a tabela `attachments(id, ticket_id, filename, content_type, size, data, created_at)`, com `data` em `BYTEA` no Postgres e `BLOB` no SQLite.
- Produz `ATTACHMENT_TYPES = ['image/jpeg', 'image/png', 'image/webp']`, `ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024` e `ATTACHMENT_MAX_PER_TICKET = 5`.
- Produz `addAttachment(input: { ticketId: number; filename: string | null; contentType: string; data: Uint8Array }): Promise<{ id: number }>`, `countAttachments(ticketId: number): Promise<number>`, `getAttachment(ticketId: number, id: number): Promise<{ contentType: string; data: Uint8Array } | null>` e `listAttachmentMeta(ticketIds: number[]): Promise<Map<number, AttachmentMeta[]>>`.
- Produz o tipo `AttachmentMeta = { id: number; filename: string | null; content_type: string; size: number }`, e `TicketWithComments` ganha `attachments: AttachmentMeta[]`.
- Produz as rotas `POST /api/interno/whatsapp/chamados/:id/anexos?phone=` (corpo bruto, `Content-Type` e `X-Filename` opcional) e `GET /api/tickets/:id/anexos/:anexoId` (sessão, mesma regra de acesso do comentário).

- [ ] **Step 1: Testes.**

```ts
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
test('uploads an image and TI downloads the same bytes', async () => {
  // POST with Content-Type image/png, X-Filename foto.png -> 201 { id }
  // GET /api/tickets/:id shows attachments [{ id, filename: 'foto.png', content_type: 'image/png', size: 8 }]
  // GET /api/tickets/:id/anexos/:anexoId as carla -> 200, Content-Type image/png, same bytes
})
test('rejects non-image types and files over 5 MB', /* text/plain -> 400; 5*1024*1024+1 bytes image/jpeg -> 400 */)
test('sixth attachment is rejected', /* 5 uploads 201, 6th 400 */)
test('upload with another phone is 404', /* phone=5511900000002 -> 404 */)
test('a user without chamados-atender who is not the author cannot download', /* ana -> 404 */)
```

- [ ] **Step 2: Rodar e ver falhar.** `bun test src/server/interno.test.ts`. Esperado: FAIL.

- [ ] **Step 3: Implementar** a tabela, `attachments.ts`, as rotas e os metadados em `listTickets`. Os metadados vêm numa consulta só, sem a coluna `data`. O upload lê o corpo com `req.arrayBuffer()` e checa o tamanho antes de gravar. A ordem de checagem é: autor, tipo, tamanho, quantidade.

- [ ] **Step 4: Rodar e ver passar.** `bun test`. Esperado: PASS.

- [ ] **Step 5: Tela.**
  - Em `TicketDetail`, quando há anexos, uma linha de miniaturas (`<img>` de até 96 px de altura, `loading="lazy"`) apontando para `${BASE_PATH}/api/tickets/<id>/anexos/<anexoId>`. Cada uma abre a imagem numa nova aba.
  - O texto alternativo é o `filename`, ou "Foto <n>" quando não houver.
  - Rodar `bun run build`. Esperado: sem erro.

- [ ] **Step 6: Commit.**

```bash
git add apps/chamados/src
git commit -m "feat(chamados): image attachments from WhatsApp"
```

### Task 5: Avisos ao gerenciador

**Arquivos:**
- Criar: `apps/chamados/src/server/whatsapp-notify.ts`
- Modificar: `apps/chamados/src/server/index.ts` (rota `PATCH /api/tickets/:id` e rota de comentário), `deploy/compose.yml`
- Testar: `apps/chamados/src/server/interno.test.ts`

**Interfaces:**
- Produz `type WhatsappNotice = { phone: string; ticketId: number; title: string; state: TicketState; comment: string | null }`.
- Produz `notifyWhatsapp(notice: WhatsappNotice): void`. Faz `POST ${WHATSAPP_URL}/whatsapp/api/interno/avisos` com `Authorization: Bearer ${WHATSAPP_INTERNAL_TOKEN}` e corpo JSON. Não devolve promessa. Uma falha vai para `console.error`. Sem `WHATSAPP_URL` ou sem token, não faz nada.
- Consome: `whatsappPhone`, `addComment(..., visibleToAuthor)`.

- [ ] **Step 1: Testes.** Um stub com `Bun.serve` na porta 0 guarda cada requisição recebida (cabeçalho `authorization` e corpo). O chamados sobe com `WHATSAPP_URL` apontando para o stub. Um helper `waitForNotices(n, ms = 2000)` espera até haver `n` avisos.

```ts
test('state change on a WhatsApp ticket sends a notice', async () => {
  // PATCH state em_andamento as carla -> 200
  // stub receives { phone: '5511900000003', ticketId, title, state: 'em_andamento', comment: null }
  // with authorization 'Bearer tok-test'
})
test('visible comment sends a notice with the comment; internal comment sends nothing', async () => {
  // visibleToAuthor true -> notice with comment 'troquei o toner' and the current state
  // visibleToAuthor false -> after 500 ms, no new notice
})
test('PATCH that does not change state sends nothing', /* only assignee changes */)
test('tickets not from WhatsApp send nothing', /* ticket created by ana via /api/tickets */)
test('manager down does not block TI', async () => {
  // separate server with WHATSAPP_URL=http://127.0.0.1:<closed port>
  // PATCH -> 200 and POST comment -> 201
})
```

- [ ] **Step 2: Rodar e ver falhar.** `bun test src/server/interno.test.ts`. Esperado: FAIL (nenhum aviso chega).

- [ ] **Step 3: Implementar** `whatsapp-notify.ts` e as duas chamadas. No `PATCH`, o aviso sai só quando `patch.state` existe e é diferente do estado anterior. No comentário, só com `visibleToAuthor === true`. Nos dois casos, só se `whatsappPhone(ticket.author)` não é nulo.

- [ ] **Step 4: Rodar e ver passar.** `bun test`. Esperado: PASS.

- [ ] **Step 5: Deploy.** Em `compose.yml`, serviço `chamados`, acrescentar `WHATSAPP_URL: http://whatsapp:8791`.

- [ ] **Step 6: Commit.**

```bash
git add apps/chamados/src deploy/compose.yml
git commit -m "feat(chamados): notify the WhatsApp manager on state changes and visible comments"
```

### Task 6: Página de conexão do WhatsApp

**Arquivos:**
- Criar: `apps/chamados/src/WhatsappPage.tsx`
- Modificar: `apps/chamados/src/server/index.ts` (rotas `/api/whatsapp/conexao`), `apps/chamados/src/lib/api.ts`, `apps/chamados/src/App.tsx` (rota `whatsapp` e `NavLink` ao lado de Setores)
- Testar: `apps/chamados/src/server/interno.test.ts`

**Interfaces:**
- Consome o contrato do gerenciador: `GET ${WHATSAPP_URL}/whatsapp/api/interno/conexao` responde `{ state: 'conectado' | 'desconectado' | 'conectando'; qr: string | null }`, onde `qr` é uma imagem em base64 no formato data URL. `POST ${WHATSAPP_URL}/whatsapp/api/interno/conexao/desconectar` também existe. As duas chamadas levam o token Bearer.
- Produz as rotas `GET /api/whatsapp/conexao` e `POST /api/whatsapp/conexao/desconectar`, só para `chamados-atender` (403 para os outros), que repassam a resposta do gerenciador. Com o gerenciador fora do ar, respondem 502 com "Gerenciador do WhatsApp indisponível.".
- Produz `api.whatsappConnection(): Promise<{ state: string; qr: string | null }>` e `api.whatsappDisconnect(): Promise<void>`.

- [ ] **Step 1: Testes** com o stub da Task 5, que passa a responder `GET .../conexao` com `{ state: 'desconectado', qr: 'data:image/png;base64,AAAA' }` e `POST .../conexao/desconectar` com 204, conferindo o Bearer.

```ts
test('TI sees the manager connection state', /* carla -> 200 with the same body */)
test('requester without chamados-atender gets 403', /* ana -> 403 */)
test('disconnect is forwarded', /* POST as carla -> 204; stub received POST */)
test('manager down: 502', /* server with closed WHATSAPP_URL -> 502 */)
```

- [ ] **Step 2: Rodar e ver falhar.** `bun test src/server/interno.test.ts`. Esperado: FAIL (404).

- [ ] **Step 3: Implementar** as rotas no `handleApi` do `index.ts`.

- [ ] **Step 4: Rodar e ver passar.** `bun test`. Esperado: PASS.

- [ ] **Step 5: Tela.**
  - `WhatsappPage` consulta `api.whatsappConnection()` a cada 3 segundos enquanto está montada e mostra um de três estados:
    - conectado: "WhatsApp conectado" e o botão "Desconectar", com confirmação.
    - conectando: "Conectando…".
    - desconectado: "Escaneie o QR code no WhatsApp do celular" e a imagem `qr`.
  - Um 403 mostra "Sem permissão.". Um 502 mostra a mensagem do servidor.
  - Rota `whatsapp` no `App` e `NavLink` "WhatsApp" depois de Setores.
  - Rodar `bun run build`. Esperado: sem erro.

- [ ] **Step 6: Commit.**

```bash
git add apps/chamados/src
git commit -m "feat(chamados): WhatsApp connection page for IT"
```
