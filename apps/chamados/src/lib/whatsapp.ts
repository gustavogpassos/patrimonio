export const WHATSAPP_AUTHOR_PREFIX = 'whatsapp:'

export function whatsappPhone(author: string): string | null {
  return author.startsWith(WHATSAPP_AUTHOR_PREFIX)
    ? author.slice(WHATSAPP_AUTHOR_PREFIX.length)
    : null
}

const MAX_TITLE = 60

export function titleFromDescription(description: string): string {
  const text = description.replace(/\s+/g, ' ').trim()
  if (text.length <= MAX_TITLE) return text
  const cut = text.slice(0, MAX_TITLE - 1)
  const space = cut.lastIndexOf(' ')
  return `${space > 0 ? cut.slice(0, space) : cut}…`
}
