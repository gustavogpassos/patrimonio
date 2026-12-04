export const SECTORS = [
  { value: 'almoxarifado', label: 'Almoxarifado' },
  { value: 'financeiro', label: 'Financeiro' },
  { value: 'ti', label: 'TI' },
] as const

export function sectorLabel(value: string | null): string {
  if (!value) return '—'
  return SECTORS.find((item) => item.value === value)?.label ?? value
}
