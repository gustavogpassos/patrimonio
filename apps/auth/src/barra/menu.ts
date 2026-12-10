import type { AppLink } from '../server/groups'

// First letter of the first and last words, uppercased.
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return ''
  const last = words.length > 1 ? words[words.length - 1]! : ''
  return (words[0]![0]! + (last[0] ?? '')).toUpperCase()
}

export const menuApps = (apps: AppLink[], current: string | null) =>
  apps.map((a) => ({ ...a, current: a.key === current }))
