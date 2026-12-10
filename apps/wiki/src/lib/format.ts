export const PAGE_TYPE_LABEL: Record<string, string> = {
  procedimento: 'Procedimento',
  tutorial: 'Tutorial',
  referencia: 'Referência',
  comunicado: 'Comunicado',
}

// The CSP forbids inline styles, so the 8 palette colors (spec section 3) map to classes.
// Literal strings so Tailwind generates them.
const SPACE_BG: Record<string, string> = {
  '#1d4ed8': 'bg-[#1d4ed8]',
  '#0f766e': 'bg-[#0f766e]',
  '#b45309': 'bg-[#b45309]',
  '#be123c': 'bg-[#be123c]',
  '#6d28d9': 'bg-[#6d28d9]',
  '#3f6212': 'bg-[#3f6212]',
  '#0e7490': 'bg-[#0e7490]',
  '#44403c': 'bg-[#44403c]',
}
export const SPACE_COLORS = Object.keys(SPACE_BG)
export const spaceBg = (color: string) => SPACE_BG[color] ?? 'bg-stone-600'

const dateFmt = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'America/Sao_Paulo',
})
export const formatDate = (iso: string) => dateFmt.format(new Date(iso))
