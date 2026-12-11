import { PathIcon } from '../shell/Shell'

// Icons from the design canvas (16-unit strokes); the color comes from currentColor.
const PATHS = {
  plus: 'M8 3v10M3 8h10',
  folder: 'M2 4h4l1 1.5h7V13H2z',
  page: 'M4 2h6l2 2v10H4z',
  pencil: 'M11 2.5l2.5 2.5L6 12.5H3.5V10z',
  clip: 'M10 4.5L5.2 9.3a1.6 1.6 0 0 0 2.3 2.3l5-5a3 3 0 0 0-4.3-4.3l-5 5a4.4 4.4 0 0 0 6.2 6.2L13 9',
} as const

export function Icon({ name, size = 16 }: { name: keyof typeof PATHS; size?: number }) {
  return <PathIcon d={PATHS[name]} size={size} />
}
