export type ImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

export const MAX_FILE_BYTES = 10_485_760
export const MAX_IMAGES = 30
export const MAX_ATTACHMENTS = 20

const starts = (b: Uint8Array, sig: number[], at = 0) => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v)

// Magic bytes only; client extension and Content-Type never count. SVG is not recognised.
export function detectImage(b: Uint8Array): ImageType | null {
  if (starts(b, [0x89, 0x50, 0x4e, 0x47])) return 'image/png'
  if (starts(b, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (starts(b, [0x47, 0x49, 0x46, 0x38])) return 'image/gif'
  if (starts(b, [0x52, 0x49, 0x46, 0x46]) && starts(b, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp'
  return null
}

// Basename, no "..", no control chars or double quotes; empty -> "arquivo"; max 200 chars.
export function sanitizeFileName(raw: string): string {
  const last = raw.split(/[/\\]/).pop() ?? ''
  const clean = last.replaceAll('..', '').replace(/[\u0000-\u001f\u007f"]/g, '').trim()
  return Array.from(clean || 'arquivo').slice(0, 200).join('')
}

// RFC 5987 value for filename*.
export const encodeRfc5987 = (s: string) =>
  encodeURIComponent(s).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
