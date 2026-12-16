# Atendimento por WhatsApp: Evolution API e gerenciador de conversas

Afeta `deploy/` e um app novo, `apps/whatsapp`. É uma das duas partes do canal WhatsApp; a outra é a API interna do chamados, em `2026-12-15-chamados-api-whatsapp-design.md`, que vem primeiro e define o contrato usado aqui.

## 1. Intenção

As pessoas dos setores devem poder relatar problemas de TI e acompanhar seus chamados pelo WhatsApp, sem abrir o `/chamados`. O WhatsApp deve virar um canal de entrada geral: outros serviços vão ser oferecidos pelo mesmo número, então toda conversa começa com um menu de triagem que encaminha para um serviço. Hoje são três opções: abrir chamado de TI, consultar chamados e falar com uma pessoa. Os próximos serviços vão ser outros sistemas internos com API. Depois podem vir um sistema de chat para serviços sem bot e agentes de IA que substituam ou ajudem o menu.

## 2. Objetivos, não-objetivos e anti-objetivos

Objetivos:

- Quem pede abre um chamado de TI inteiro pelo WhatsApp, com fotos se quiser, e recebe o número dele.
- Quem pede consulta o estado e os últimos comentários dos próprios chamados.
- Quem pede pode chamar uma pessoa; a partir daí o bot fica calado até a conversa terminar.
- Toda conversa fica registrada com um estado, para que cada mensagem nova continue a conversa ou comece outra por uma regra fixa.
- Mensagem fora do fluxo e áudio têm respostas definidas, sem deixar a conversa travada.
- Quem pediu recebe um aviso quando a TI muda o estado do chamado ou deixa um comentário para ele.

Não-objetivos (nesta entrega):

- Tela de chat para atendentes. O atendente responde pelo celular ou pelo WhatsApp Web do número conectado.
- Agentes de IA e serviços além dos três acima.
- Respostas de quem pediu anexadas a um chamado existente.
- Transcrição de áudio; vídeo e documentos.
- Expor o Evolution ou o gerenciador fora da rede do Docker.

Anti-objetivos (é falha mesmo que funcione):

- Uma mensagem posterior de quem pediu cair como comentário num chamado que não tem relação. Por isso todo fluxo termina quando o número do chamado é gerado.
- O bot responder numa conversa que uma pessoa assumiu.
- O Evolution (uma imagem grande de terceiros que lê conteúdo do WhatsApp, que não é confiável) conseguir alcançar chamados, auth ou patrimônio, que confiam nos cabeçalhos `X-User-*`.

## 3. Restrições

- Tudo roda no Compose existente (`deploy/compose.yml`). O Evolution e o gerenciador usam o Postgres que já sobe para a intranet, cada um com seu database. Imagens com tag fixa, nunca `latest`.
- Mesma stack dos outros apps: Bun, TypeScript, Postgres pelo cliente SQL do Bun, sem framework novo.
- Instalações existentes atualizam pelo `sudo ./install.sh` (`deploy/update.sh`). O `deploy/postgres/init.sh` só roda num volume novo e o `deploy/setup.sh` recusa quando o `deploy/.env` já existe.
- O Evolution não assina o webhook; a autenticação das chamadas dele é um token secreto na URL do webhook.
- O número conectado é uma linha dedicada do hospital, sem conversas pessoais. Por isso não há lista de remetentes permitidos nem rotina de apagar histórico; tudo o que passa pelo número é registrado.
- Sem Active Directory e sem e-mail. O fuso para "mesmo dia" é `America/Sao_Paulo`.

## 4. Abordagens consideradas

1. **Gerenciador próprio em Bun (`apps/whatsapp`) com database próprio.** O Evolution manda cada mensagem para o gerenciador. O gerenciador guarda o estado da conversa e chama a API interna do chamados com um token. Usa a mesma stack e os mesmos padrões dos outros apps e deixa um lugar certo para serviços e agentes futuros. Custa um container e um database a mais. **Escolhida.**
2. **Lógica do bot dentro do chamados.** Sem container extra, mas o chamados passaria a misturar a fila da TI com conversas de WhatsApp, justamente a parte que vai crescer. Descartada.
3. **Typebot ou n8n conduzindo o fluxo.** O menu fica editável numa tela, mas entra uma ferramenta pesada a mais para operar e para entrar no backup, e os agentes futuros ficam presos a ela. Descartada.

Também foi avaliado usar o `gflhub/whatsapp-platform` como container. Ele é um SaaS multi-tenant em Next.js sobre Supabase, com agenda, Google Calendar, Gemini, Meta Cloud API e prospector; rodar aqui exigiria Supabase self-hosted. Descartado como container. O parser de webhook do Evolution (`lib/whatsapp/inbound-evolution.ts`, incluindo a resolução de `@lid` para telefone via `remoteJidAlt`) e o cliente de envio baseado em `fetch` (`lib/whatsapp/providers/evolution.ts`) são copiados e adaptados para `apps/whatsapp`.

## 5. Desenho

### 5.1 Containers, redes e deploy

```
WhatsApp <-> evolution (Evolution API v2, db "evolution", sem Redis)
                 | webhook POST http://whatsapp:8791/whatsapp/api/webhook/<token>
                 v
             whatsapp (apps/whatsapp, Bun, db "whatsapp")
                 | Bearer WHATSAPP_INTERNAL_TOKEN
                 v
             chamados  /chamados/api/interno/whatsapp/*   (contrato na spec da API)
                 | avisos e tela de conexão
                 v
             whatsapp  /whatsapp/api/interno/*
```

- `evolution`: imagem oficial do Evolution API v2, tag fixa. `DATABASE_PROVIDER=postgresql`, cache em Redis desligado e cache local ligado. `AUTHENTICATION_API_KEY` vem do `.env`. Sem porta no host e sem location no nginx.
- `whatsapp`: app novo, porta 8791, prefixo `/whatsapp`, healthcheck em `GET /whatsapp/api/health` como os outros apps. Sem location no nginx e sem frontend.
- Redes: uma segunda rede do Compose, `whatsapp`, com `evolution`, `whatsapp` e `postgres`. O `evolution` fica só na rede `whatsapp`; `whatsapp` e `postgres` ficam nas duas. Assim o Evolution não alcança chamados, auth, patrimônio nem wiki. A saída para a internet do Evolution funciona pela bridge padrão.
- Bancos: database e usuário `evolution` e `whatsapp` no Postgres da intranet. Na instalação, o `deploy/postgres/init.sh` cria os dois junto com os outros. Na atualização, o `update.sh` cria os que faltarem antes de subir os containers, e inclui os dois no dump.
- Segredos: o `deploy/.env` ganha `EVOLUTION_DB_PASSWORD`, `EVOLUTION_API_KEY`, `WHATSAPP_DB_PASSWORD`, `WHATSAPP_WEBHOOK_TOKEN` e `WHATSAPP_INTERNAL_TOKEN`, gerados pelo `setup.sh` e acrescentados pelo `update.sh` quando faltarem.
- O `uninstall.sh --apagar-dados` já remove o volume inteiro; nada a acrescentar.
- `docs/intranet.md` ganha a seção do WhatsApp e a nova ordem de subida.

### 5.2 Instância, conexão e rotas internas do gerenciador

Uma instância do Evolution, um número. Ao subir, o gerenciador garante que a instância existe (cria se faltar), com o webhook apontado para ele mesmo, assinando só `MESSAGES_UPSERT`. A página de conexão do chamados consulta o estado e o QR por polling em `GET .../interno/conexao`, sem eventos de conexão. A operação é idempotente.

Rotas internas do gerenciador, todas com `Authorization: Bearer <WHATSAPP_INTERNAL_TOKEN>`:

- `GET /whatsapp/api/interno/conexao`: `{ state, qr }`, com `state` em `conectado`, `desconectado` ou `conectando`, e `qr` como imagem em base64 quando houver.
- `POST /whatsapp/api/interno/conexao/desconectar`: desconecta (logout) o número.
- `POST /whatsapp/api/interno/avisos`: recebe `{ phone, ticketId, title, state, comment }` do chamados e envia o aviso (5.8).

A página que usa a conexão fica no `/chamados` (spec da API, 5.6).

### 5.3 Registro das conversas

Database `whatsapp`:

- `conversations`: id, phone (identidade de quem pediu, ver 5.7), contact_name (`pushName`, pode vir vazio ou ser um apelido), state, step, service, data (JSON com o que o fluxo já coletou: setor, descrição, ids das fotos, lista mostrada na consulta), ticket_id, close_reason, created_at, last_message_at, closed_at.
- `messages`: id, conversation_id, direction (`in`, `bot`, `atendente`), whatsapp_message_id (único; também evita duplicar as reentregas do Evolution), kind (`texto`, `foto`, `audio`, `outro`), body, sent_at (vindo do `messageTimestamp` do WhatsApp).

Estados:

| estado | significado |
| --- | --- |
| `em_fluxo` | o bot está conduzindo |
| `aguardando_atendimento` | quem pediu escolheu falar com uma pessoa e ninguém respondeu ainda |
| `em_atendimento` | uma pessoa respondeu |
| `encerrada` | fechada; `close_reason` é `protocolo`, `consulta`, `inatividade`, `virada_dia`, `atendente`, `opcao_invalida` ou `falha` |

### 5.4 Regra para cada mensagem recebida

Todos os horários comparados são os timestamps das mensagens do WhatsApp, não o relógio do servidor. Para uma mensagem recebida de um número:

1. Buscar a última conversa desse número.
2. Não existe, ou está `encerrada`: abrir uma conversa nova (menu).
3. A última mensagem dela (de qualquer lado: quem pediu, bot ou atendente) é de um dia anterior em `America/Sao_Paulo`: fechar com `virada_dia` e abrir uma nova.
4. Está `em_fluxo` e passaram mais de 15 minutos desde a última mensagem: fechar com `inatividade` e abrir uma nova. Nenhuma mensagem é enviada no minuto 15; quem pediu só vê o menu quando escrever de novo.
5. Está `aguardando_atendimento` ou `em_atendimento`: registrar a mensagem (texto, foto, áudio ou outro) e não enviar nada. A regra dos 15 minutos não vale aqui.
6. Nos demais casos, entregar a mensagem ao passo atual do fluxo.

Uma conversa nova aberta pelos passos 2, 3 ou 4 responde com o menu, qualquer que seja o conteúdo da mensagem que a abriu.

Ignorados por completo: mensagens de grupo, status e chamadas de voz.

### 5.5 Respostas fora do fluxo

Valem para conversas `em_fluxo`:

- **Opção inválida.** Num passo que espera uma opção numerada (menu, setor, escolha de chamado, confirmação das fotos), qualquer resposta de texto ou foto que não seja uma opção válida recebe `Opção inválida.` A conversa fecha com `opcao_invalida`, uma nova é aberta, e o bot manda o menu em seguida.
- **Áudio.** Em qualquer passo, recebe `Não consigo ouvir áudios. Por favor, escreva sua mensagem.` O passo atual se repete e a conversa não fecha.
- **Vídeo, documento, figurinha e outros tipos.** Em qualquer passo, mesma resposta do áudio, com o texto `Só consigo ler texto e fotos.`

### 5.6 Fluxos

Menu (conversa nova):

```
Olá, <nome>! Como posso ajudar?
1 - Abrir chamado de TI
2 - Consultar meus chamados
3 - Falar com um atendente
```

**Abrir chamado de TI**

1. O bot lista os setores ativos (buscados no chamados a cada vez), numerados.
2. Quem pede escolhe um número.
3. O bot pede a descrição do problema. Este passo aceita texto e fotos: uma foto com legenda conta a legenda como descrição; fotos sem legenda ficam guardadas e o bot continua esperando o texto. Áudio cai na regra de 5.5.
4. Recebida a descrição, o bot pergunta: `Se quiser, envie fotos do problema. Para registrar o chamado, responda 1.` Fotos enviadas aqui também ficam guardadas, sem resposta do bot a cada uma. Até 5 fotos no total; as excedentes recebem `Limite de 5 fotos atingido.` e não são guardadas.
5. Com `1`, o gerenciador cria o chamado pela API interna, baixa cada foto guardada do Evolution e anexa ao chamado. O bot responde `Chamado #<id> registrado. A TI vai te avisar por aqui.` A conversa fecha com `protocolo`, com `ticket_id` preenchido. A próxima mensagem começa do menu.

Se a foto não puder ser anexada (baixar falhou, tipo ou tamanho recusado), o chamado continua registrado e a resposta acrescenta `Não consegui anexar <n> foto(s).`

**Consultar meus chamados**

1. O gerenciador busca os chamados do número na API interna. Sem nenhum: `Você não tem chamados recentes.` e a conversa fecha com `consulta`.
2. Com um só, vai direto para o passo 3. Com mais de um, o bot lista numerados (número do chamado, título curto, estado) e pede a escolha.
3. O bot mostra número, título, setor, estado, data de abertura e os últimos comentários da TI que foram marcados para quem pediu. A conversa fecha com `consulta`.

**Falar com um atendente**

O bot responde `Certo, um atendente vai responder por aqui.` O estado passa a `aguardando_atendimento`.

**Falha da API do chamados.** Em qualquer fluxo, se o chamados não responder, o bot avisa que não conseguiu agora e pede para tentar mais tarde. A conversa fecha com `falha`, para não ficar nenhum fluxo pela metade.

Os serviços são uma lista no gerenciador: um módulo por serviço, dono dos próprios passos. Um serviço novo acrescenta uma opção no menu e um módulo. Não há mecanismo de plugin além disso.

### 5.7 Identidade

As conversas são identificadas pelo telefone de quem pediu, só com dígitos (por exemplo `5511999998888`), resolvido como no parser copiado: quando o `remoteJid` é um `@lid`, o telefone vem do `remoteJidAlt`. Quando não dá para resolver um telefone, a conversa é identificada pelo JID bruto, para que o fluxo funcione mesmo assim. Esse mesmo valor é o `phone` enviado à API do chamados.

### 5.8 Mensagens do atendente, encerramento e avisos

O Evolution também entrega as mensagens enviadas pelo número conectado (`fromMe`). As mensagens do próprio bot voltam dessa forma também, então o gerenciador grava o id devolvido por cada envio que faz. Uma mensagem `fromMe` com id desconhecido é de um atendente:

- Ela passa a conversa de `aguardando_atendimento` para `em_atendimento` e atualiza `last_message_at`.
- Se o texto começa com `Atendimento encerrado` (sem diferenciar maiúsculas nem acentos), a conversa fecha com `atendente`. Quem pediu recebe esse texto, então o fim fica claro para os dois lados.
- Uma mensagem `fromMe` para um número cuja conversa está `em_fluxo` ou `encerrada` (o atendente puxando conversa) é registrada, mas não abre conversa nova.

A regra do dia (passo 3 de 5.4) fecha qualquer conversa com pessoa que o atendente esqueceu de encerrar.

Avisos vindos do chamados (`POST /whatsapp/api/interno/avisos`): o gerenciador manda, por exemplo, `Chamado #42 (Impressora do financeiro): resolvido.` e, quando houver, `Comentário da TI: troquei o toner.` O aviso é registrado como mensagem `bot` na última conversa do número se ela estiver aberta; senão, não entra em conversa nenhuma. Ele nunca abre nem reabre conversa, e a resposta de quem pediu cai na regra normal (menu).

## 6. Decidido pelo usuário

- Só dois containers novos: o Evolution e o gerenciador. O gerenciador fala com o chamados por uma API interna, dentro do Docker.
- O Evolution e o gerenciador usam o Postgres da intranet, com databases criados na instalação e na atualização.
- O autor do chamado é o número do WhatsApp, mais o nome do contato quando houver.
- O bot pergunta o setor e a descrição antes de abrir o chamado.
- Menu de triagem na entrada, porque outros serviços vão chegar; hoje: abrir chamado, consultar chamados e falar com uma pessoa.
- Consulta de estado e últimos comentários dos chamados.
- Gerar o número do chamado encerra o fluxo; nada é anexado pelo WhatsApp a chamados existentes.
- Mensagem fora do fluxo responde `Opção inválida`, encerra a conversa e reinicia no menu.
- Áudio tem resposta própria. Fotos são anexadas ao chamado.
- 15 minutos de inatividade encerram um fluxo do bot, comparando os horários das mensagens.
- Uma conversa cuja última mensagem é de um dia anterior fecha quando chega uma mensagem nova, não importa quem mandou a última.
- Conversas com pessoa fecham quando o atendente manda uma mensagem que começa com `Atendimento encerrado`; a regra do dia é a garantia.
- O número conectado é uma linha dedicada.
- Spec e plano separados por produto: este sistema de atendimento e a API do chamados.

## 7. Decisões tomadas neste desenho (conferir)

- Passo extra de fotos depois da descrição, encerrado com `1`. Sem ele, um álbum de fotos (que o WhatsApp manda como várias mensagens) cairia em parte depois do chamado já registrado, numa conversa nova, e geraria `Opção inválida`.
- Áudio, vídeo e documento repetem o passo em vez de contar como opção inválida.
- Na consulta, com um só chamado, o bot mostra direto sem pedir escolha.
- O Evolution fica isolado na própria rede `whatsapp`.
- Identidade `@lid` que não se resolve cai para o JID bruto.
- Nenhuma mensagem no momento em que a inatividade expira.
- As fotos são baixadas do Evolution só na hora de registrar o chamado, sem cópia no database `whatsapp`.

## 8. Fica a cargo de quem construir

- Tag exata da imagem do Evolution e os nomes das variáveis de ambiente para a versão fixada.
- Como baixar a mídia no Evolution da versão fixada (endpoint de mídia em base64 ou webhook com base64).
- Redação das mensagens do bot além das que estão acima.
- Estilo de migração do schema, seguindo os apps existentes.
- Testes: a regra da conversa (5.4), as respostas fora do fluxo (5.5), os passos de cada fluxo (5.6) e a detecção do atendente (5.8) como funções puras com testes unitários; as mudanças de deploy cobertas nos `deploy/*.test.sh` existentes.
