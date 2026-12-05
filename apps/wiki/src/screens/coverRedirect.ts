export const MISSING_TEXT = 'Esta página não está neste endereço. Ela pode ter sido movida ou apagada.'

export type ResolveResult =
  | { kind: 'page'; pageId: string }
  | { kind: 'folder'; spaceKey: string; folderId: string }
  | { kind: 'space'; spaceKey: string }
  | { kind: 'missing'; redirect: string }

export type Outcome =
  | { action: 'redirect'; to: string; toast: string }
  | { action: 'cover'; spaceKey: string; expandFolderId: string | null }
  | { action: 'page'; pageId: string }

// What the shell does with a GET /wiki/api/resolve answer. Only `missing` carries a toast.
export function coverRedirect(r: ResolveResult): Outcome {
  switch (r.kind) {
    case 'missing':
      return { action: 'redirect', to: r.redirect, toast: MISSING_TEXT }
    case 'folder':
      return { action: 'cover', spaceKey: r.spaceKey, expandFolderId: r.folderId }
    case 'space':
      return { action: 'cover', spaceKey: r.spaceKey, expandFolderId: null }
    case 'page':
      return { action: 'page', pageId: r.pageId }
  }
}
