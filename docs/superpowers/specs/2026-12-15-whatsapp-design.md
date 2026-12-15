# Canal WhatsApp: Evolution API e gerenciador de conversas

Afeta `deploy/`, `apps/chamados` e um app novo, `apps/whatsapp`.

## 1. Intenção

As pessoas dos setores devem poder relatar problemas de TI pelo WhatsApp, sem abrir o `/chamados`. O sistema de chamados passa a ser um registro interno da TI: só a TI usa as telas, e quem pede nunca faz login. O autor do chamado passa a ser o número de WhatsApp de quem pediu.

O WhatsApp deve virar um canal de entrada geral. Outros serviços vão ser oferecidos pelo mesmo número, então toda conversa começa com um menu de triagem que encaminha para um serviço. Hoje são duas opções: abrir chamado de TI ou falar com uma pessoa. Os próximos serviços vão ser outros sistemas internos com API. Depois podem vir um sistema de chat para serviços sem bot e agentes de IA que substituam ou ajudem o menu.

## 2. Objetivos, não-objetivos e anti-objetivos

Objetivos:

- Quem pede abre um chamado de TI inteiro pelo WhatsApp e recebe o número dele.
- Quem pede pode chamar uma pessoa; a partir daí o bot fica calado até a conversa terminar.
- Toda conversa fica registrada com um estado, para que cada mensagem nova continue a conversa ou comece outra por uma regra fixa.
- Quando a TI muda o estado de um chamado vindo do WhatsApp ou comenta nele, quem pediu recebe um aviso de mão única.
- A TI conecta o número (QR code) por dentro do `/chamados`.

Não-objetivos (nesta entrega):

- Tela de chat para atendentes. O atendente responde pelo celular ou pelo WhatsApp Web do número conectado.
- Agentes de IA e qualquer serviço além do chamado de TI.
- Respostas de quem pediu anexadas a um chamado existente.
- Tratamento de mídia (imagem, áudio, documento).
- Expor o Evolution ou o gerenciador fora da rede do Docker.

Anti-objetivos (é falha mesmo que funcione):

- Uma mensagem posterior de quem pediu cair como comentário num chamado que não tem relação. Por isso todo fluxo termina quando o número do chamado é gerado.
- O bot responder numa conversa que uma pessoa assumiu.
- O Evolution (uma imagem grande de terceiros que lê conteúdo do WhatsApp, que não é confiável) conseguir alcançar chamados, auth ou patrimônio, que confiam nos cabeçalhos `X-User-*`.

## 3. Restrições

- Tudo roda no Compose existente (`deploy/compose.yml`), com o Postgres 16 que já está lá. Imagens com tag fixa, nunca `latest`.
- Mesma stack dos outros apps: Bun, TypeScript, Postgres pelo cliente SQL do Bun, sem framework novo.
- Instalações existentes precisam atualizar pelo `sudo ./install.sh` (`deploy/update.sh`). O `deploy/postgres/init.sh` só roda num volume novo e o `deploy/setup.sh` recusa quando o `deploy/.env` já existe. Por isso o `update.sh` também precisa criar os databases, usuários e segredos novos quando faltarem.
- O Evolution não assina o webhook; a autenticação das chamadas dele é um token secreto na URL do webhook.
- O número conectado é uma linha dedicada do hospital, sem conversas pessoais. Por isso não há lista de remetentes permitidos nem rotina de apagar histórico; tudo o que passa pelo número é registrado.
- Sem Active Directory e sem e-mail. O fuso para "mesmo dia" é `America/Sao_Paulo`.

## 4. Abordagens consideradas

1. **Gerenciador próprio em Bun (`apps/whatsapp`) com database próprio.** O Evolution manda cada mensagem para o gerenciador. O gerenciador guarda o estado da conversa e chama uma rota interna do chamados com um token. Usa a mesma stack e os mesmos padrões dos outros apps e deixa um lugar certo para serviços e agentes futuros. Custa um container e um database a mais. **Escolhida.**
2. **Lógica do bot dentro do chamados.** Sem container extra, mas o chamados passaria a misturar a fila da TI com conversas de WhatsApp, justamente a parte que vai crescer. Descartada.
3. **Typebot ou n8n conduzindo o fluxo.** O menu fica editável numa tela, mas entra uma ferramenta pesada a mais para operar e para entrar no backup, e os agentes futuros ficam presos a ela. Descartada.

Também foi avaliado usar o `gflhub/whatsapp-platform` como container. Ele é um SaaS multi-tenant em Next.js sobre Supabase (auth, RLS, chave de serviço), com agenda, Google Calendar, Gemini, Meta Cloud API e prospector. Rodar aqui exigiria Supabase self-hosted, então foi descartado como container. O parser de webhook do Evolution (`lib/whatsapp/inbound-evolution.ts`, incluindo a resolução de `@lid` para telefone via `remoteJidAlt`) e o cliente de envio baseado em `fetch` (`lib/whatsapp/providers/evolution.ts`) são copiados e adaptados para `apps/whatsapp`.

## 5. Desenho

### 5.1 Containers

```
WhatsApp <-> evolution (Evolution API v2, db "evolution", sem Redis)
                 | webhook POST http://whatsapp:8791/whatsapp/api/webhook/<token>
                 v
             whatsapp (apps/whatsapp, Bun, db "whatsapp")
                 | Bearer WHATSAPP_INTERNAL_TOKEN
                 v
             chamados  /chamados/api/interno/whatsapp/*
                 | ao mudar estado / comentar num chamado do WhatsApp
                 v
             whatsapp  /whatsapp/api/interno/avisos
```

- `evolution`: imagem oficial do Evolution API v2, tag fixa. `DATABASE_PROVIDER=postgresql`, database e usuário próprios (`evolution`), cache em Redis desligado e cache local ligado. `AUTHENTICATION_API_KEY` vem do `.env`. Sem porta no host e sem location no nginx.
- Redes: uma segunda rede do Compose, `whatsapp`, com `evolution`, `whatsapp` e `postgres`. O `evolution` fica só na rede `whatsapp`; `whatsapp` e `postgres` ficam nas duas. Assim o Evolution não alcança chamados, auth, patrimônio nem wiki. A saída para a internet do Evolution funciona pela bridge padrão.
- `whatsapp`: app novo, porta 8791, prefixo `/whatsapp`, healthcheck em `GET /whatsapp/api/health` como os outros apps. Sem location no nginx: nada nele é acessível de fora. Sem frontend.
- O `deploy/.env` ganha `EVOLUTION_DB_PASSWORD`, `EVOLUTION_API_KEY`, `WHATSAPP_DB_PASSWORD`, `WHATSAPP_WEBHOOK_TOKEN` e `WHATSAPP_INTERNAL_TOKEN`, gerados pelo `setup.sh` e acrescentados pelo `update.sh` quando faltarem.
- Os dois usam o Postgres que já sobe para a intranet, cada um com seu database e usuário. Na instalação, o `deploy/postgres/init.sh` cria `evolution` e `whatsapp` junto com os outros. Na atualização, o `update.sh` cria os que faltarem (instalações existentes não passam pelo `init.sh`), antes de subir os containers, e faz o dump dos dois junto com os outros.
- O `uninstall.sh --apagar-dados` já remove o volume inteiro; nada a acrescentar.

### 5.2 Instância e conexão

Uma instância do Evolution, um número. Ao subir, o gerenciador garante que a instância existe (cria se faltar), com o webhook apontado para ele mesmo e os eventos de que precisa (`MESSAGES_UPSERT`, `CONNECTION_UPDATE`, `QRCODE_UPDATED`). A operação é idempotente.

A TI conecta o número por uma página nova no `/chamados` (só para `chamados-atender`). Ela mostra o estado da conexão e, quando desconectado, o QR code. O backend do chamados pergunta ao gerenciador (`GET /whatsapp/api/interno/conexao`, com o token Bearer), que pergunta ao Evolution. A página consulta periodicamente enquanto está aberta e tem um botão para desconectar (logout) o número.

### 5.3 Registro das conversas

Database `whatsapp`:

- `conversations`: id, phone (identidade de quem pediu, ver 5.6), contact_name (`pushName`, pode vir vazio ou ser um apelido), state, step, service, sector_id, ticket_id, close_reason, created_at, last_message_at, closed_at.
- `messages`: id, conversation_id, direction (`in`, `bot`, `atendente`), whatsapp_message_id (único; também evita duplicar as reentregas do Evolution), body, sent_at (vindo do `messageTimestamp` do WhatsApp).

Estados:

| estado | significado |
| --- | --- |
| `em_fluxo` | o bot está conduzindo (menu, setor, descrição) |
| `aguardando_atendimento` | quem pediu escolheu falar com uma pessoa e ninguém respondeu ainda |
| `em_atendimento` | uma pessoa respondeu |
| `encerrada` | fechada; `close_reason` é `protocolo`, `inatividade`, `virada_dia`, `atendente` ou `falha` |

### 5.4 Regra para cada mensagem recebida

Todos os horários comparados são os timestamps das mensagens do WhatsApp, não o relógio do servidor. Para uma mensagem de texto recebida de um número:

1. Buscar a última conversa desse número.
2. Não existe, ou está `encerrada`: abrir uma conversa nova (menu).
3. A última mensagem dela (de qualquer lado: quem pediu, bot ou atendente) é de um dia anterior em `America/Sao_Paulo`: fechar com `virada_dia` e abrir uma nova.
4. Está `em_fluxo` e passaram mais de 15 minutos desde a última mensagem: fechar com `inatividade` e abrir uma nova. Nenhuma mensagem é enviada no minuto 15; quem pediu só vê o menu quando escrever de novo.
5. Está `aguardando_atendimento` ou `em_atendimento`: registrar a mensagem e não enviar nada. A regra dos 15 minutos não vale aqui.
6. Nos demais casos, continuar o fluxo no passo em que está.

Ignorados por completo: mensagens de grupo, status e chamadas de voz. Mídia durante `em_fluxo` recebe uma resposta curta ("só consigo ler texto") e o passo se repete. Mídia numa conversa com pessoa é registrada como um marcador.

### 5.5 Fluxos

Menu (conversa nova):

```
Olá, <nome>! Como posso ajudar?
1 - Abrir chamado de TI
2 - Falar com um atendente
```

Qualquer coisa que não seja uma opção válida repete o menu.

Chamado de TI:

1. O bot lista os setores ativos do chamados, numerados (buscados no chamados a cada vez).
2. Quem pede escolhe um número; um número inválido repete a lista.
3. O bot pede a descrição do problema, e a pessoa responde.
4. O gerenciador cria o chamado pela rota interna. O bot responde `Chamado #<id> registrado. A TI vai te avisar por aqui.` A conversa fecha com `protocolo` e `ticket_id` preenchido. A próxima mensagem começa do menu.

Se o chamados não responder, o bot avisa que não conseguiu registrar agora e pede para tentar mais tarde. A conversa fecha com `falha`, para não ficar nenhum fluxo pela metade.

Falar com um atendente: o bot responde `Certo, um atendente vai responder por aqui.` O estado passa a `aguardando_atendimento`.

Os serviços são uma lista no gerenciador: um módulo por serviço, dono dos próprios passos. Um serviço novo acrescenta uma opção no menu e um módulo. Não há mecanismo de plugin além disso.

### 5.6 Identidade

As conversas são identificadas pelo telefone de quem pediu, só com dígitos (por exemplo `5511999998888`), resolvido como no parser copiado: quando o `remoteJid` é um `@lid`, o telefone vem do `remoteJidAlt`. Quando não dá para resolver um telefone, a conversa é identificada pelo JID bruto, para que o fluxo funcione mesmo assim, e o autor do chamado passa a ser esse JID.

O autor do chamado é gravado como `whatsapp:<telefone>`; o nome do autor é o `pushName` ou, se vier vazio, o telefone.

### 5.7 Mensagens do atendente e encerramento

O Evolution também entrega as mensagens enviadas pelo número conectado (`fromMe`). As mensagens do próprio bot voltam dessa forma também, então o gerenciador grava o id devolvido por cada envio que faz. Uma mensagem `fromMe` com id desconhecido é de um atendente:

- Ela passa a conversa de `aguardando_atendimento` para `em_atendimento` e atualiza `last_message_at`.
- Se o texto começa com `Atendimento encerrado` (sem diferenciar maiúsculas nem acentos), a conversa fecha com `atendente`. Quem pediu recebe esse texto, então o fim fica claro para os dois lados.
- Uma mensagem `fromMe` para um número cuja conversa está `em_fluxo` ou `encerrada` (o atendente puxando conversa) é registrada, mas não abre conversa nova.

A regra do dia (passo 3 de 5.4) fecha qualquer conversa com pessoa que o atendente esqueceu de encerrar.

### 5.8 Mudanças no chamados

As rotas internas são tratadas antes da checagem de `X-User-*` e exigem `Authorization: Bearer <WHATSAPP_INTERNAL_TOKEN>` (comparação em tempo constante):

- `GET /chamados/api/interno/whatsapp/setores`: setores ativos (id e nome).
- `POST /chamados/api/interno/whatsapp/chamados` `{ phone, contactName, sectorId, description }`: cria um chamado com título tirado do começo da descrição (uns 60 caracteres, cortados numa palavra), prioridade `media`, estado `aberto`, autor `whatsapp:<telefone>` e nome do autor como em 5.6. Valida setor e descrição como a rota de criação atual. Devolve o chamado.

nginx: `location ^~ /chamados/api/interno/ { return 404; }`, como o bloqueio das rotas internas do auth.

Avisos: quando um chamado cujo autor começa com `whatsapp:` muda para qualquer outro estado (`em_andamento`, `resolvido`, `cancelado` ou de volta a `aberto`) ou recebe um comentário marcado como visível para quem pediu (ver abaixo), o chamados envia `{ phone, ticketId, state, comment }` para `http://whatsapp:8791/whatsapp/api/interno/avisos` com o mesmo token Bearer. O gerenciador manda, por exemplo, `Chamado #42: resolvido. Comentário da TI: troquei o toner.` É disparar e esquecer: uma falha vai para o log e nunca trava a ação da TI. O aviso é registrado como mensagem `bot` na última conversa do número se ela estiver aberta; senão, não entra em conversa nenhuma. Ele nunca abre nem reabre conversa, e a resposta de quem pediu cai na regra normal (menu).

Comentários internos: a TI usa comentários como notas internas, então só vai para o WhatsApp o que for marcado. A tabela `comments` ganha a coluna `visible_to_author` (booleano, padrão falso), nos dois bancos (SQLite e Postgres). Em chamados do WhatsApp, a caixa de comentário mostra a opção "Enviar para quem abriu (WhatsApp)", desmarcada por padrão; a rota de comentário aceita o campo e grava. Na tela, os comentários enviados aparecem marcados como tal. Mudança de estado continua gerando aviso sempre; um comentário interno nunca entra no aviso de mudança de estado.

Telas: a lista e o quadro mostram os chamados do WhatsApp com o nome e o número do autor. Página nova "WhatsApp" para a conexão (5.2).

## 6. Decidido pelo usuário

- Só dois containers novos: o Evolution e o gerenciador. O gerenciador fala com o chamados por uma API interna, dentro do Docker.
- O autor do chamado é o número do WhatsApp, mais o nome do contato quando houver.
- O bot pergunta o setor e a descrição antes de abrir o chamado.
- Menu de triagem na entrada, porque outros serviços vão chegar; hoje: chamado de TI e falar com uma pessoa.
- Gerar o número do chamado encerra o fluxo; nada é anexado pelo WhatsApp a chamados existentes.
- 15 minutos de inatividade encerram um fluxo do bot, comparando os horários das mensagens.
- Uma conversa cuja última mensagem é de um dia anterior fecha quando chega uma mensagem nova, não importa quem mandou a última.
- Conversas com pessoa fecham quando o atendente manda uma mensagem que começa com `Atendimento encerrado`; a regra do dia é a garantia.

- A TI usa comentários como notas internas, então só vai para o WhatsApp o comentário marcado.
- O número conectado é uma linha dedicada.
- O Evolution e o gerenciador usam o Postgres da intranet, com databases criados na instalação e na atualização.

## 7. Decisões tomadas neste desenho (conferir)

- Título tirado do começo da descrição; prioridade `media`.
- A lista de setores é a tabela `sectors` do próprio chamados, não os `setores` do auth.
- Comentário fica interno por padrão; a TI marca o que vai para o WhatsApp (decidido pelo usuário: precisa de filtro; a forma, uma opção desmarcada na caixa de comentário, é decisão deste desenho).
- A página de QR e conexão fica no `/chamados`, não numa interface do gerenciador.
- Identidade `@lid` que não se resolve cai para o JID bruto.
- Nenhuma mensagem no momento em que a inatividade expira.
- O Evolution fica isolado na própria rede `whatsapp` (5.1).
- Avisos em toda mudança de estado, não só na resolução.

## 8. Fica a cargo de quem construir

- Tag exata da imagem do Evolution e os nomes das variáveis de ambiente para a versão fixada.
- Redação das mensagens do bot além das que estão acima.
- Intervalo de consulta da página de conexão.
- Estilo de migração do schema, seguindo os apps existentes.
- Testes: a regra da conversa (5.4) e a detecção do atendente (5.7) como funções puras com testes unitários, como em `apps/chamados/src/server/*.test.ts`; as mudanças de deploy cobertas nos `deploy/*.test.sh` existentes.
