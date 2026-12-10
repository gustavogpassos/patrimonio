// Identity forwarded by nginx after the auth service accepted the session.
// Standalone on purpose: copied verbatim into chamados and wiki.
export type Actor = { id: string; login: string; name: string; groups: string[] }

function decodeName(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function actorFromHeaders(h: Headers): Actor | null {
  const id = h.get('X-User-Id')
  if (!id) return null
  return {
    id,
    login: h.get('X-User-Login') ?? '',
    name: decodeName(h.get('X-User-Name') ?? ''),
    groups: (h.get('X-User-Groups') ?? '').split(',').filter(Boolean),
  }
}
