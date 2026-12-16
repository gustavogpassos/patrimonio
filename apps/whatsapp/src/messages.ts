export const OPCAO_INVALIDA = 'Opção inválida.'
export const NAO_OUCO_AUDIO = 'Não consigo ouvir áudios. Por favor, escreva sua mensagem.'
export const SO_TEXTO_E_FOTO = 'Só consigo ler texto e fotos.'
export const PEDIR_DESCRICAO = 'Descreva o problema com suas palavras.'
export const PEDIR_FOTOS = 'Se quiser, envie fotos do problema. Para registrar o chamado, responda 1.'
export const LIMITE_FOTOS = 'Limite de 5 fotos atingido.'
export const AGUARDE_ATENDENTE = 'Certo, um atendente vai responder por aqui.'
export const SEM_CHAMADOS = 'Você não tem chamados recentes.'
export const SEM_SETORES = 'Nenhum setor disponível no momento. Tente mais tarde.'
export const FALHA_CHAMADOS = 'Não consegui acessar o sistema de chamados agora. Tente novamente mais tarde.'

export const registrado = (id: number) => `Chamado #${id} registrado. A TI vai te avisar por aqui.`
export const NAO_ANEXEI = (n: number) => `Não consegui anexar ${n} foto(s).`

export const menuText = (nome: string) =>
  `${nome ? `Olá, ${nome}!` : 'Olá!'} Como posso ajudar?\n1 - Abrir chamado de TI\n2 - Consultar meus chamados\n3 - Falar com um atendente`

const numbered = (lines: string[]) => lines.map((l, i) => `${i + 1} - ${l}`).join('\n')

export const sectorsText = (sectors: { id: number; name: string }[]) =>
  `Para qual setor é o chamado?\n${numbered(sectors.map((s) => s.name))}`

const STATE_PT: Record<string, string> = {
  aberto: 'aberto',
  em_andamento: 'em andamento',
  resolvido: 'resolvido',
  cancelado: 'cancelado',
}
const stateText = (s: string) => STATE_PT[s] ?? s

const dateText = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso))

export const listaText = (tickets: { id: number; title: string; state: string }[]) =>
  `Qual chamado você quer ver?\n${numbered(tickets.map((t) => `#${t.id} ${t.title} (${stateText(t.state)})`))}`

export const detalheText = (t: {
  id: number
  title: string
  state: string
  sector: string | null
  created_at: string
  comments: { body: string }[]
}) =>
  [
    `Chamado #${t.id}: ${t.title}`,
    ...(t.sector ? [`Setor: ${t.sector}`] : []),
    `Estado: ${stateText(t.state)}`,
    `Aberto em: ${dateText(t.created_at)}`,
    ...t.comments.map((c) => `Comentário da TI: ${c.body}`),
  ].join('\n')

export const avisoText = (notice: { id: number; title: string; state: string; comment?: string | null }) =>
  `Chamado #${notice.id} (${notice.title}): ${stateText(notice.state)}.${notice.comment ? ` Comentário da TI: ${notice.comment}` : ''}`
