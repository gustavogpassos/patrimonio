# Atendimento por WhatsApp — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Objetivo:** Subir o Evolution API e um gerenciador de conversas em Bun (`apps/whatsapp`). O gerenciador faz a triagem por menu, abre e consulta chamados pela API interna do chamados, encaminha para atendente e manda os avisos da TI.

**Arquitetura:** O Evolution entrega cada mensagem por webhook ao gerenciador. O gerenciador separa a lógica em três partes:

- funções puras: leitura do webhook, regra da conversa, passos dos fluxos e textos;
- um `Store` (Postgres na intranet, em memória nos testes);
- clientes HTTP do Evolution e do chamados.

`handle.ts` amarra as três partes. O Evolution fica numa rede própria do Compose, sem acesso aos apps da intranet.

**Stack:** Bun 1.4 (`Bun.serve`, `Bun.SQL`, `bun:test`), TypeScript, Evolution API v2, Postgres 16, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-12-15-whatsapp-atendimento-design.md`

**Depende de:** `docs/superpowers/plans/2026-12-15-chamados-api-whatsapp.md` concluído. O contrato da API interna do chamados está na spec `2026-12-15-chamados-api-whatsapp-design.md`, seção 5.2.

Caminhos relativos à raiz do checkout na branch `feat/whatsapp`. Comandos do app rodam em `apps/whatsapp`; os testes de deploy rodam na raiz.

## Restrições globais

- Sem dependência de runtime: só Bun. `devDependencies` só com `@types/bun` e `typescript`, como os outros apps.
- O gerenciador escuta na porta `8791`, prefixo `/whatsapp`, com healthcheck em `GET /whatsapp/api/health`. Sem frontend e sem location no nginx.
- Webhook do Evolution: `POST /whatsapp/api/webhook/<WHATSAPP_WEBHOOK_TOKEN>`. Com o token errado, responde 404.
- Rotas internas (`/whatsapp/api/interno/*`): `Authorization: Bearer <WHATSAPP_INTERNAL_TOKEN>`, comparado em tempo constante. Sem token ou com o token errado, 401.
- Fuso para "mesmo dia": `America/Sao_Paulo`. Inatividade: mais de 15 minutos (`15 * 60 * 1000` ms), comparando os timestamps do WhatsApp.
- Frase de encerramento do atendente: o texto começa com `Atendimento encerrado`, sem diferenciar maiúsculas nem acentos.
- Até 5 fotos por chamado.
- Textos do bot exatamente como na spec 5.5 e 5.6, centralizados em `src/messages.ts`.
- Estados: `em_fluxo`, `aguardando_atendimento`, `em_atendimento`, `encerrada`. Motivos: `protocolo`, `consulta`, `inatividade`, `virada_dia`, `atendente`, `opcao_invalida`, `falha`.
- Imagens com tag fixa no compose, nunca `latest`.
- Variáveis novas no `deploy/.env`: `EVOLUTION_DB_PASSWORD`, `EVOLUTION_API_KEY`, `WHATSAPP_DB_PASSWORD`, `WHATSAPP_WEBHOOK_TOKEN`, `WHATSAPP_INTERNAL_TOKEN`.

## Foco de revisão

- A mesma mensagem entregue duas vezes pelo Evolution (reentrega do webhook): o bot responde uma vez só. Teste na Task 4.
- Mensagem do próprio bot voltando como `fromMe`: não pode ser tratada como atendente nem passar a conversa para `em_atendimento`. Teste na Task 4.
- Instalação existente sem as variáveis e databases novos: `update.sh` acrescenta os segredos sem mexer nos existentes, cria os bancos e sobe tudo. Teste na Task 5.
- Mensagens de dois números diferentes chegando intercaladas: cada um segue o próprio fluxo, sem misturar. Teste na Task 4.
- Mensagem que chega exatamente aos 15 minutos, ou à meia-noite no horário de Brasília: segue a regra "mais de 15 minutos" e o dia local, não o UTC. Teste na Task 2.

## Decisões deste plano

- A lógica da conversa é testada com funções puras e com um `Store` em memória. As consultas do `Store` em Postgres têm testes próprios, que rodam quando `TEST_DATABASE_URL` está definido e são pulados quando não está.
- A mídia é baixada pelo endpoint de base64 do Evolution na hora de registrar o chamado. Para isso o Evolution precisa guardar as mensagens no próprio banco (`DATABASE_SAVE_DATA_NEW_MESSAGE=true`).
- Os nomes das rotas e variáveis do Evolution abaixo são os da v2. Quem implementar fixa a tag e confere esses nomes na documentação dessa versão, ajustando o cliente da Task 4 se algum mudou (Task 5, Step 1).

## Estrutura de arquivos

| Arquivo | Responsabilidade |
| --- | --- |
| `apps/whatsapp/package.json`, `tsconfig.json`, `Dockerfile`, `.dockerignore` | app Bun, no padrão do `apps/chamados` (porta 8791, sem build de frontend) |
| `src/evolution/parse.ts` | webhook `messages.upsert` → `InboundEvent` (adaptado do whatsapp-platform) |
| `src/evolution/client.ts` | instância, conexão, logout, envio de texto, download de mídia |
| `src/chamados.ts` | cliente da API interna do chamados |
| `src/messages.ts` | todos os textos do bot e do aviso |
| `src/conversation/rules.ts` | regra para cada mensagem (spec 5.4) e frase de encerramento |
| `src/conversation/flows.ts` | menu, abrir chamado, consultar, atendente, respostas fora do fluxo |
| `src/store.ts` | tipo `Store` e implementação em Postgres (schema incluído) |
| `src/handle.ts` | amarra evento → regra → fluxo → envio → gravação; também trata os avisos |
| `src/server/index.ts` | `Bun.serve`, rotas, garantia da instância ao subir |
| `src/test/memory-store.ts` | `Store` em memória para os testes |
| `deploy/compose.yml`, `postgres/init.sh`, `setup.sh`, `update.sh`, `*.test.sh` | containers, rede, bancos e segredos |
| `docs/intranet.md` | seção do WhatsApp |

---

### Task 1: App base e leitura do webhook

**Arquivos:**
- Criar: `apps/whatsapp/package.json`, `apps/whatsapp/tsconfig.json`, `apps/whatsapp/Dockerfile`, `apps/whatsapp/.dockerignore`, `apps/whatsapp/src/evolution/parse.ts`, `apps/whatsapp/src/evolution/parse.test.ts`

**Interfaces:**
- Produz:

```ts
export type MessageKind = 'texto' | 'foto' | 'audio' | 'outro'
export type InboundEvent = {
  phone: string            // dígitos; JID bruto quando não resolve (spec 5.7)
  contactName: string      // pushName, '' quando ausente
  fromMe: boolean
  messageId: string
  kind: MessageKind
  text: string | null      // conversation, extendedTextMessage.text ou caption da imagem
  sentAt: Date             // messageTimestamp (segundos) → Date
}
export function parseWebhook(body: unknown): InboundEvent | null
```

- Fonte: copiar `lib/whatsapp/inbound-evolution.ts` do `gflhub/whatsapp-platform` (`gh api repos/gflhub/whatsapp-platform/contents/lib/whatsapp/inbound-evolution.ts --jq .content | base64 -d`) e adaptar. Ficam a resolução `@lid` → `remoteJidAlt`, o descarte de grupo (`@g.us`), de `status@broadcast` e de chamadas, e a leitura do texto. Entram `pushName`, `imageMessage.caption`, `kind` e `fromMe` como campo (sem descartar). O que é de agendamento sai.

- [ ] **Step 1: Testes** em `parse.test.ts`, com payloads `messages.upsert` montados à mão:

```ts
test('text message', () => expect(parseWebhook(upsert({ remoteJid: '5511999998888@s.whatsapp.net', pushName: 'Maria', message: { conversation: 'oi' }, messageTimestamp: 1765800000 })))
  .toEqual({ phone: '5511999998888', contactName: 'Maria', fromMe: false, messageId: 'M1', kind: 'texto', text: 'oi', sentAt: new Date(1765800000 * 1000) }))
test('@lid resolves phone from remoteJidAlt', /* remoteJid 'abc@lid', remoteJidAlt '5511999998888@s.whatsapp.net' -> phone '5511999998888' */)
test('@lid without alt keeps the raw jid', /* phone 'abc@lid' */)
test('image with caption is foto with text', /* imageMessage { caption: 'tela azul' } -> kind 'foto', text 'tela azul' */)
test('audio, video, document', /* audioMessage -> 'audio'; videoMessage/documentMessage/stickerMessage -> 'outro' */)
test('fromMe is kept', /* key.fromMe true -> fromMe true */)
test('ignored: group, status broadcast, other events, missing key', /* each -> null */)
test('missing pushName gives empty contactName', () => /* '' */)
```

- [ ] **Step 2: Rodar e ver falhar.** `cd apps/whatsapp && bun install && bun test src/evolution/parse.test.ts`. Esperado: FAIL.

- [ ] **Step 3: Implementar** `package.json` (scripts `start: bun src/server/index.ts` e `test: bun test`), `tsconfig.json` com o alias `@/*` → `./src/*`, o `Dockerfile` (`oven/bun:1.4.3`, sem `bun run build`, `ENV PORT=8791`, `EXPOSE 8791`) e `parse.ts`.

- [ ] **Step 4: Rodar e ver passar.** Mesmo comando. Esperado: PASS.

- [ ] **Step 5: Commit.**

```bash
git add apps/whatsapp
git commit -m "feat(whatsapp): app skeleton and Evolution webhook parser"
```

### Task 2: Regra da conversa

**Arquivos:**
- Criar: `apps/whatsapp/src/conversation/rules.ts`, `apps/whatsapp/src/conversation/rules.test.ts`

**Interfaces:**
- Produz:

```ts
export type ConversationState = 'em_fluxo' | 'aguardando_atendimento' | 'em_atendimento' | 'encerrada'
export type CloseReason = 'protocolo' | 'consulta' | 'inatividade' | 'virada_dia' | 'atendente' | 'opcao_invalida' | 'falha'
export type Decision =
  | { action: 'abrir'; fechar: CloseReason | null }   // fecha a anterior (se houver motivo) e abre nova
  | { action: 'continuar' }                            // entrega ao passo do fluxo
  | { action: 'silencio' }                             // só registra
export function decide(latest: { state: ConversationState; lastMessageAt: Date } | null, at: Date): Decision
export function sameLocalDay(a: Date, b: Date): boolean        // America/Sao_Paulo
export function isClosingPhrase(text: string | null): boolean
```

- [ ] **Step 1: Testes.**

```ts
const t = (iso: string) => new Date(iso)
test('no conversation or closed: open without closing', () => {
  expect(decide(null, t('2026-12-15T13:00:00Z'))).toEqual({ action: 'abrir', fechar: null })
  expect(decide({ state: 'encerrada', lastMessageAt: t('2026-12-15T12:59:00Z') }, t('2026-12-15T13:00:00Z'))).toEqual({ action: 'abrir', fechar: null })
})
test('previous local day closes any state', () => {
  // 2026-12-15T02:59Z is 23:59 on 12/14 in Brasília; 03:01Z is 00:01 on 12/15
  for (const state of ['em_fluxo', 'aguardando_atendimento', 'em_atendimento'] as const)
    expect(decide({ state, lastMessageAt: t('2026-12-15T02:59:00Z') }, t('2026-12-15T03:01:00Z'))).toEqual({ action: 'abrir', fechar: 'virada_dia' })
})
test('same local day across UTC midnight does not close', /* 20:00 and 23:30 Brasília (23:00Z and 02:30Z) in em_atendimento -> silencio */)
test('flow: exactly 15 min continues, 15 min + 1 s closes by inactivity', () => {
  const last = t('2026-12-15T13:00:00Z')
  expect(decide({ state: 'em_fluxo', lastMessageAt: last }, t('2026-12-15T13:15:00Z'))).toEqual({ action: 'continuar' })
  expect(decide({ state: 'em_fluxo', lastMessageAt: last }, t('2026-12-15T13:15:01Z'))).toEqual({ action: 'abrir', fechar: 'inatividade' })
})
test('with a person, 3 hours later on the same day: silence', /* aguardando and em_atendimento -> silencio */)
test('closing phrase', () => {
  expect(isClosingPhrase('Atendimento encerrado. Obrigado!')).toBe(true)
  expect(isClosingPhrase('  atendimento ENCERRADO')).toBe(true)
  expect(isClosingPhrase('Atendimento encerrádo')).toBe(true)
  expect(isClosingPhrase('O atendimento encerrado')).toBe(false)
  expect(isClosingPhrase(null)).toBe(false)
})
```

- [ ] **Step 2: Rodar e ver falhar.** `bun test src/conversation/rules.test.ts`. Esperado: FAIL.

- [ ] **Step 3: Implementar.** `sameLocalDay` compara `Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format()` das duas datas. `isClosingPhrase` normaliza com `normalize('NFD')`, remove os diacríticos, passa para minúsculas, apara e checa o prefixo.

- [ ] **Step 4: Rodar e ver passar.** Mesmo comando. Esperado: PASS.

- [ ] **Step 5: Commit.**

```bash
git add apps/whatsapp/src/conversation
git commit -m "feat(whatsapp): conversation continuation rules"
```

### Task 3: Fluxos e textos

**Arquivos:**
- Criar: `apps/whatsapp/src/messages.ts`, `apps/whatsapp/src/chamados.ts`, `apps/whatsapp/src/conversation/flows.ts`, `apps/whatsapp/src/conversation/flows.test.ts`

**Interfaces:**
- Produz, em `chamados.ts`, o cliente do contrato da spec da API (seção 5.2):

```ts
export class ChamadosError extends Error {}
export type Chamados = {
  sectors(): Promise<{ id: number; name: string }[]>
  createTicket(input: { phone: string; contactName: string; sectorId: number; description: string }): Promise<{ id: number }>
  attach(ticketId: number, phone: string, file: { contentType: string; data: Uint8Array; filename: string | null }): Promise<void>
  listTickets(phone: string): Promise<{ id: number; title: string; state: string; created_at: string }[]>
  ticket(id: number, phone: string): Promise<{ id: number; title: string; state: string; sector: string | null; created_at: string; comments: { body: string; created_at: string }[] }>
}
export function chamadosClient(baseUrl: string, token: string): Chamados   // qualquer falha HTTP ou de rede -> ChamadosError
```

- Produz, em `flows.ts`:

```ts
export type FlowData = {
  step: 'menu' | 'setor' | 'descricao' | 'fotos' | 'escolha_chamado'
  sectors?: { id: number; name: string }[]
  sectorId?: number
  description?: string
  photoIds?: string[]                    // messageId das fotos guardadas
  ticketIds?: number[]                   // lista mostrada na consulta
}
export type FlowInput = { kind: MessageKind; text: string | null; messageId: string; phone: string; contactName: string }
export type FlowResult = {
  replies: string[]
  data: FlowData                         // estado seguinte (ignorado quando fecha)
  state?: 'aguardando_atendimento'       // falar com atendente
  close?: CloseReason                    // fecha a conversa
  reopenMenu?: boolean                   // opção inválida: abrir nova conversa já no menu
  ticketId?: number
}
export type FlowDeps = { chamados: Chamados; downloadPhoto(messageId: string): Promise<{ contentType: string; data: Uint8Array }> }
export function startMenu(contactName: string): FlowResult
export function stepFlow(data: FlowData, input: FlowInput, deps: FlowDeps): Promise<FlowResult>
```

- Regras que os testes fixam (spec 5.5 e 5.6):
  - **Opção inválida:** num passo de opção (`menu`, `setor`, `escolha_chamado`, `fotos` quando não é foto e não é `1`), devolve `replies: [OPCAO_INVALIDA]`, `close: 'opcao_invalida'` e `reopenMenu: true`.
  - **Áudio:** em qualquer passo, devolve `[NAO_OUCO_AUDIO]` e os mesmos `data`.
  - **Outros tipos:** `kind 'outro'` devolve `[SO_TEXTO_E_FOTO]` e os mesmos `data`.
  - **Descrição:** no passo `descricao`, foto sem legenda é guardada sem resposta; foto com legenda ou texto define a descrição e leva ao passo `fotos`, com `[PEDIR_FOTOS]`.
  - **Fotos:** no passo `fotos`, cada foto é guardada sem resposta. A partir da sexta, a resposta é `[LIMITE_FOTOS]` e a foto não é guardada.
  - **Registro:** `1` no passo `fotos` cria o chamado e anexa as fotos. Uma foto que falhar não desfaz o chamado e acrescenta `NAO_ANEXEI(n)` à resposta de registro. Fecha com `protocolo` e `ticketId`.
  - **Falha do chamados:** qualquer `ChamadosError` em criar, listar setores, listar ou detalhar devolve `[FALHA_CHAMADOS]` e `close: 'falha'`.

- [ ] **Step 1: Testes** com um `Chamados` falso em memória e um `downloadPhoto` falso:

```ts
test('menu', () => expect(startMenu('Maria').replies).toEqual([menuText('Maria')]))
test('option 1 lists sectors; invalid sector reopens the menu', async () => {
  const r1 = await stepFlow({ step: 'menu' }, txt('1'), deps)
  expect(r1.replies).toEqual([sectorsText([{ id: 3, name: 'Financeiro' }, { id: 1, name: 'TI' }])])
  const r2 = await stepFlow(r1.data, txt('9'), deps)
  expect(r2).toMatchObject({ replies: [OPCAO_INVALIDA], close: 'opcao_invalida', reopenMenu: true })
})
test('full path with album: description, 2 photos, 1 registers and attaches', async () => {
  // menu -> '1' -> '2' (Financeiro) -> foto without caption -> 'impressora parada' -> foto -> '1'
  // expect createTicket called with { sectorId: 3, description: 'impressora parada', phone, contactName }
  // expect attach called 2x; final replies [registrado(42)]; close 'protocolo'; ticketId 42
})
test('photo with caption is the description', /* caption 'tela azul' -> step fotos, description 'tela azul', photoIds [id] */)
test('sixth photo hits the limit', /* 5 photos stored, 6th -> [LIMITE_FOTOS], photoIds length 5 */)
test('failed attach still registers', /* downloadPhoto throws on 1 of 2 -> replies [registrado(42) + NAO_ANEXEI(1)] */)
test('audio repeats the step and does not close', /* in step setor -> [NAO_OUCO_AUDIO], data.step 'setor', no close */)
test('photo on the menu is an invalid option', /* kind foto in step menu -> close opcao_invalida */)
test('lookup: none, one (shown directly), several (choose)', async () => {
  // listTickets [] -> [SEM_CHAMADOS], close 'consulta'
  // listTickets [#7] -> ticket(7) -> [detalheText(...)], close 'consulta'
  // listTickets [#9, #7] -> [listaText(...)], step 'escolha_chamado'; '2' -> detail of #7, close 'consulta'
})
test('option 3 waits for a person', /* -> [AGUARDE_ATENDENTE], state 'aguardando_atendimento' */)
test('chamados down closes with failure', /* sectors() throws ChamadosError -> [FALHA_CHAMADOS], close 'falha' */)
```

- [ ] **Step 2: Rodar e ver falhar.** `bun test src/conversation/flows.test.ts`. Esperado: FAIL.

- [ ] **Step 3: Implementar `messages.ts`.** Constantes e funções de texto com as frases da spec, ao pé da letra:
  - `OPCAO_INVALIDA = 'Opção inválida.'`
  - `NAO_OUCO_AUDIO = 'Não consigo ouvir áudios. Por favor, escreva sua mensagem.'`
  - `SO_TEXTO_E_FOTO = 'Só consigo ler texto e fotos.'`
  - `PEDIR_FOTOS = 'Se quiser, envie fotos do problema. Para registrar o chamado, responda 1.'`
  - `LIMITE_FOTOS = 'Limite de 5 fotos atingido.'`
  - `AGUARDE_ATENDENTE = 'Certo, um atendente vai responder por aqui.'`
  - `SEM_CHAMADOS = 'Você não tem chamados recentes.'`
  - `registrado(id) = 'Chamado #<id> registrado. A TI vai te avisar por aqui.'`
  - `NAO_ANEXEI(n) = 'Não consegui anexar <n> foto(s).'`
  - `menuText(nome)`: as 4 linhas da spec 5.6; com nome vazio, `Olá! Como posso ajudar?`
  - `sectorsText`, `listaText`, `detalheText`, `FALHA_CHAMADOS`, `PEDIR_DESCRICAO` e `avisoText(notice)`: redação livre, em português, seguindo o tom da spec.

- [ ] **Step 4: Implementar `chamados.ts` e `flows.ts`.** O telefone vai codificado com `encodeURIComponent` na query.

- [ ] **Step 5: Rodar e ver passar.** `bun test`. Esperado: PASS.

- [ ] **Step 6: Commit.**

```bash
git add apps/whatsapp/src
git commit -m "feat(whatsapp): triage menu, ticket, lookup and attendant flows"
```

### Task 4: Store, orquestração e servidor

**Arquivos:**
- Criar: `apps/whatsapp/src/store.ts`, `apps/whatsapp/src/store.test.ts`, `apps/whatsapp/src/test/memory-store.ts`, `apps/whatsapp/src/evolution/client.ts`, `apps/whatsapp/src/handle.ts`, `apps/whatsapp/src/handle.test.ts`, `apps/whatsapp/src/server/index.ts`, `apps/whatsapp/src/server/index.test.ts`

**Interfaces:**
- Produz, em `store.ts`:

```ts
export type Conversation = {
  id: number; phone: string; contactName: string; state: ConversationState
  data: FlowData; ticketId: number | null; closeReason: CloseReason | null
  lastMessageAt: Date
}
export type Store = {
  latest(phone: string): Promise<Conversation | null>
  open(phone: string, contactName: string, at: Date, data: FlowData): Promise<Conversation>
  update(id: number, patch: Partial<Pick<Conversation, 'state' | 'data' | 'ticketId'>> & { lastMessageAt?: Date }): Promise<void>
  close(id: number, reason: CloseReason, at: Date): Promise<void>
  // false when whatsapp_message_id already exists (Evolution redelivery)
  record(m: { conversationId: number | null; direction: 'in' | 'bot' | 'atendente'; messageId: string; kind: MessageKind; body: string | null; sentAt: Date }): Promise<boolean>
  isBotMessage(messageId: string): Promise<boolean>
}
export function postgresStore(sql: SQL): Promise<Store>   // import { SQL } from 'bun'   // cria as tabelas (CREATE TABLE IF NOT EXISTS) ao abrir
```

- Schema conforme a spec 5.3. A coluna `data` é `JSONB`. `messages.whatsapp_message_id` é `UNIQUE`. Índice em `conversations(phone, id DESC)`.

- Produz, em `evolution/client.ts`:

```ts
export type Evolution = {
  ensureInstance(webhookUrl: string): Promise<void>
  connection(): Promise<{ state: 'conectado' | 'desconectado' | 'conectando'; qr: string | null }>
  logout(): Promise<void>
  sendText(phone: string, text: string): Promise<string>       // devolve o key.id da mensagem enviada
  downloadMedia(messageId: string): Promise<{ contentType: string; data: Uint8Array }>
}
export function evolutionClient(opts: { url: string; apiKey: string; instance: string }): Evolution
```

  Rotas v2, todas com o cabeçalho `apikey` (conferir na versão fixada):
  - `POST /instance/create`
  - `GET /instance/connectionState/{instance}`
  - `GET /instance/connect/{instance}`
  - `DELETE /instance/logout/{instance}`
  - `POST /message/sendText/{instance}`
  - `POST /chat/getBase64FromMediaMessage/{instance}`

  Estados do Evolution: `open` vira `conectado`, `connecting` vira `conectando`, e qualquer outro vira `desconectado`.

- Produz, em `handle.ts`:

```ts
export type Deps = { store: Store; evolution: Evolution; chamados: Chamados }
export function handleInbound(event: InboundEvent, deps: Deps): Promise<void>
export function handleNotice(notice: { phone: string; ticketId: number; title: string; state: string; comment: string | null }, deps: Deps): Promise<void>
```

  Comportamento de `handleInbound`:
  - Mensagens de um mesmo número são processadas em série, por uma fila de promessas por telefone num `Map`. Números diferentes rodam em paralelo.
  - Entrada (`fromMe` falso): grava com `record`; se a mensagem já existia, para. Depois aplica `decide`.
    - `abrir`: fecha a anterior com o motivo, abre uma nova e responde com `startMenu`.
    - `continuar`: chama `stepFlow` e aplica o resultado. Com `reopenMenu`, abre uma conversa nova e manda o menu depois de `Opção inválida.`.
    - `silencio`: só atualiza `lastMessageAt`.
  - Cada texto enviado é gravado como `bot`, com o id devolvido por `sendText`.
  - `fromMe` com id de bot: só registro. `fromMe` com outro id é do atendente e segue a spec 5.8.

- [ ] **Step 1: Testes de `handle.ts`** com `memory-store.ts`, um `Evolution` falso (guarda os envios e devolve ids `B1`, `B2`…) e o `Chamados` falso da Task 3:

```ts
test('redelivery of the same message gets one answer', /* handleInbound same event 2x -> sent.length === 1 */)
test('bot message coming back as fromMe does not become attendant', async () => {
  // option 3 -> aguardando; then fromMe event with messageId 'B2' (the bot's) -> state still aguardando_atendimento
})
test('attendant reply moves to em_atendimento; closing phrase closes with atendente', /* fromMe 'H1' -> em_atendimento; fromMe 'H2' 'Atendimento encerrado' -> encerrada/atendente */)
test('in human attention the bot stays silent', /* incoming text in em_atendimento -> sent unchanged */)
test('invalid option: "Opção inválida." then menu, old conversation closed', /* sent == [OPCAO_INVALIDA, menuText]; two conversations, first opcao_invalida */)
test('two numbers interleaved do not mix flows', async () => {
  // A: '1' (sectors), B: '1' (sectors), A: '2', B: '1' -> A in sector Financeiro, B in TI
})
test('attendant message to a number in em_fluxo is recorded and opens nothing', /* conversation count unchanged */)
test('notice goes to the number and is recorded in its open conversation', /* handleNotice -> sent [avisoText]; record direction bot */)
test('notice without an open conversation opens nothing', /* latest closed -> conversation count unchanged */)
```

- [ ] **Step 2: Testes de `store.ts`** marcados com `test.skipIf(!process.env.TEST_DATABASE_URL)`. Cobrem `open`/`latest` (a mais recente por telefone), `record` devolvendo `false` na segunda vez com o mesmo id, `close` e `data` JSON indo e voltando.

- [ ] **Step 3: Testes de `server/index.test.ts`.** Sobem `src/server/index.ts` com `WHATSAPP_TEST_FAKES=1`, que usa o `Store` em memória e um Evolution falso (desligado fora dos testes):

```ts
test('health is open', /* GET /whatsapp/api/health -> 200 */)
test('webhook with wrong token: 404; right token: 200', /* POST /whatsapp/api/webhook/x -> 404 */)
test('internal routes require the Bearer', /* GET /whatsapp/api/interno/conexao without token -> 401; with -> 200 */)
test('notice with invalid body: 400', /* POST avisos {} -> 400 */)
```

- [ ] **Step 4: Rodar e ver falhar.** `bun test`. Esperado: FAIL.

- [ ] **Step 5: Implementar** `memory-store.ts`, `store.ts`, `client.ts`, `handle.ts` e `server/index.ts`. No boot, `ensureInstance(\`http://whatsapp:8791/whatsapp/api/webhook/${WHATSAPP_WEBHOOK_TOKEN}\`)`: se falhar, registra no log e tenta de novo a cada 30 segundos, sem derrubar o processo e sem afetar o healthcheck. O webhook responde 200 logo e processa sem bloquear a resposta. As variáveis são `DATABASE_URL`, `EVOLUTION_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_INSTANCE` (padrão `intranet`), `CHAMADOS_URL`, `WHATSAPP_WEBHOOK_TOKEN`, `WHATSAPP_INTERNAL_TOKEN` e `PORT`.

- [ ] **Step 6: Rodar e ver passar.** `bun test`. Esperado: PASS (os testes do Postgres aparecem como skip). Com Postgres local:

```bash
docker run --rm -d --name wa-pg -p 55432:5432 -e POSTGRES_PASSWORD=x postgres:16
TEST_DATABASE_URL=postgres://postgres:x@127.0.0.1:55432/postgres bun test src/store.test.ts
docker stop wa-pg
```

  Esperado: PASS.

- [ ] **Step 7: Commit.**

```bash
git add apps/whatsapp
git commit -m "feat(whatsapp): store, orchestration and HTTP server"
```

### Task 5: Containers, rede, bancos e segredos

**Arquivos:**
- Modificar: `deploy/compose.yml`, `deploy/postgres/init.sh`, `deploy/setup.sh`, `deploy/update.sh`, `deploy/.env.example`, `deploy/compose.test.sh`, `deploy/setup.test.sh`, `docs/intranet.md`

**Interfaces:**
- Consome: o app `apps/whatsapp` (porta 8791) e o chamados com `WHATSAPP_INTERNAL_TOKEN` e `WHATSAPP_URL` (plano da API).

- [ ] **Step 1: Fixar a versão do Evolution.**
  - Escolher a tag v2 estável mais recente da imagem oficial e conferir na documentação dessa versão:
    - as variáveis `SERVER_URL`, `AUTHENTICATION_API_KEY`, `DATABASE_ENABLED`, `DATABASE_PROVIDER`, `DATABASE_CONNECTION_URI`, `DATABASE_SAVE_DATA_NEW_MESSAGE`, `CACHE_REDIS_ENABLED` e `CACHE_LOCAL_ENABLED`;
    - as rotas usadas pelo `client.ts`.
  - Ajustar o `client.ts` se algum nome mudou, e rodar `bun test` no app.

- [ ] **Step 2: Testes de deploy** no estilo dos existentes:
  - `compose.test.sh`:
    - o serviço `evolution` existe, sem porta no host, com a tag fixa e sem `latest`, e está só na rede `whatsapp`;
    - o serviço `whatsapp` existe, sem porta no host, com healthcheck em `/whatsapp/api/health`, nas redes `intranet` e `whatsapp`;
    - o `postgres` está nas duas redes;
    - não há location `/whatsapp/` no nginx.
  - `setup.test.sh`: o `.env` gerado tem as 5 variáveis novas, não vazias. Numa instalação com um `.env` antigo, sem elas, o `update.sh` (com `INTRANET_SKIP_PULL=1`) acrescenta as 5 e mantém byte a byte as linhas que já existiam. O dump inclui `evolution` e `whatsapp`.

- [ ] **Step 3: Rodar e ver falhar.** `bash deploy/compose.test.sh && bash deploy/setup.test.sh`. Esperado: FAIL.

- [ ] **Step 4: Implementar.**
  - `compose.yml`:
    - rede `whatsapp`;
    - serviço `evolution`, com `DATABASE_CONNECTION_URI: postgres://evolution:${EVOLUTION_DB_PASSWORD}@postgres:5432/evolution`, `DATABASE_SAVE_DATA_NEW_MESSAGE: "true"`, `CACHE_REDIS_ENABLED: "false"`, `CACHE_LOCAL_ENABLED: "true"` e `depends_on` do postgres saudável;
    - serviço `whatsapp`, com `depends_on` de evolution iniciado, chamados saudável e postgres saudável;
    - `EVOLUTION_DB_PASSWORD` e `WHATSAPP_DB_PASSWORD` no `environment` do postgres;
    - `postgres` nas duas redes.
  - `init.sh`: `CREATE USER`/`CREATE DATABASE` para `evolution` e `whatsapp`.
  - `setup.sh`: gera as 5 variáveis. As senhas de banco saem do `hex24`. A API key e os dois tokens saem de `openssl rand -hex 32`.
  - `update.sh`:
    - antes de subir o postgres, acrescenta ao `.env` cada uma das 5 variáveis que faltar, com o mesmo gerador do `setup.sh`;
    - depois que o postgres sobe, para `evolution` e `whatsapp`, cria usuário e banco quando `SELECT 1 FROM pg_roles WHERE rolname = '<db>'` não retorna linha, com `compose exec -T postgres psql -U postgres -v ON_ERROR_STOP=1`;
    - inclui os dois nas listas de dump e de rotação.
  - `.env.example`: as 5 variáveis, vazias.
  - `docs/intranet.md`: uma seção "WhatsApp", que explica:
    - o que é o canal e os links para as duas specs;
    - como conectar o número em `/chamados/whatsapp`;
    - a frase `Atendimento encerrado`;
    - a nova ordem de subida (Postgres, auth, patrimônio, wiki e chamados, evolution, whatsapp, nginx).
  - A árvore do repositório no `intranet.md` ganha `apps/whatsapp/`.

- [ ] **Step 5: Rodar e ver passar.** `bash deploy/compose.test.sh && bash deploy/setup.test.sh`. Esperado: sem `FAIL`.

- [ ] **Step 6: Subida real.** Na raiz, com um `.env` de teste:

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env up -d --build --wait
```

  Esperado: todos `healthy`. `docker compose ... logs whatsapp` mostra que a instância foi garantida. Para conferir o isolamento:

```bash
docker compose -f deploy/compose.yml exec evolution wget -qO- -T 3 http://chamados:8788/chamados/api/health
```

  Esperado: falha de resolução ou de conexão.

- [ ] **Step 7: Commit.**

```bash
git add deploy docs/intranet.md
git commit -m "feat(deploy): Evolution API and WhatsApp manager containers"
```

### Task 6: Verificação ponta a ponta com um número real

**Arquivos:** nenhum novo. Esta task é uma checagem manual, que só a pessoa com o celular da linha consegue fazer. Quem implementar prepara o ambiente e acompanha.

- [ ] **Step 1:** Em `http://<IP>/chamados/whatsapp`, entrar com um usuário da TI e escanear o QR com o celular da linha. Esperado: "WhatsApp conectado".
- [ ] **Step 2:** De outro celular, mandar "oi". Esperado: o menu com o nome do perfil.
- [ ] **Step 3:** Abrir um chamado escolhendo setor, mandando a descrição e um álbum de 2 fotos e respondendo `1`. Esperado: "Chamado #N registrado.", e o chamado aparece no `/chamados` com as 2 miniaturas e o autor "Nome · número".
- [ ] **Step 4:** No `/chamados`, mudar o estado para em andamento e deixar um comentário marcado e outro interno. Esperado: 2 avisos no WhatsApp, sem o comentário interno.
- [ ] **Step 5:** Escolher "Consultar meus chamados". Esperado: o detalhe do chamado com o comentário marcado e sem o interno.
- [ ] **Step 6:** Mandar um áudio no menu (o passo se repete) e depois "abc" (`Opção inválida.` e o menu de novo).
- [ ] **Step 7:** Escolher a opção 3. Pelo celular da linha, responder e depois mandar "Atendimento encerrado". Esperado: o bot fica calado durante a conversa com a pessoa. A próxima mensagem recebe o menu.
