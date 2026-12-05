import { BASE_PATH } from '../base-path'
import type { ResolveResult } from '../screens/coverRedirect'

export type Space = { id: string; key: string; name: string; color: string; description: string; canEdit: boolean }
export type TreeNode = { id: string; parentId: string | null; kind: 'page' | 'folder'; title: string; slug: string; pageType: string | null }
export type PageData = {
  id: string
  spaceId: string
  spaceKey: string
  spaceName: string
  spaceColor: string
  parentId: string | null
  title: string
  slug: string
  pageType: string
  bodyHtml: string
  createdAt: string
  updatedAt: string
  updatedByName: string
  path: string
  attachments: { id: string; originalName: string; byteSize: number }[]
}
export type SearchHit = { pageId: string; title: string; spaceKey: string; spaceName: string }

// `code` is the API error code (spec section 10); undefined for network failures.
export class ApiError extends Error {
  code: string | undefined
  status: number
  constructor(status: number, code?: string) {
    super(code ?? 'erro')
    this.status = status
    this.code = code
  }
}

export function goToLogin() {
  const rest = window.location.pathname.slice(BASE_PATH.length) || '/'
  window.location.href = `${BASE_PATH}/api/auth/login?next=${encodeURIComponent(rest)}`
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_PATH}/api${path}`, init)
  if (res.status === 401) {
    goToLogin()
    return new Promise<T>(() => {}) // page is navigating away
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new ApiError(res.status, body?.error)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

const jsonInit = (method: string, data: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
})

export const api = {
  session: () => request<{ sub: string; email: string; name: string; root: boolean }>('/session'),
  spaces: () => request<Space[]>('/spaces'),
  tree: (key: string) => request<{ nodes: TreeNode[] }>(`/spaces/${encodeURIComponent(key)}/tree`).then((r) => r.nodes),
  resolve: (path: string) => request<ResolveResult>(`/resolve?path=${encodeURIComponent(path)}`),
  page: (id: string) => request<PageData>(`/pages/${id}`),
  search: (q: string) => request<{ results: SearchHit[] }>(`/search?q=${encodeURIComponent(q)}`).then((r) => r.results),
  createFolder: (key: string, parentId: string | null, title: string) =>
    request<TreeNode>(`/spaces/${encodeURIComponent(key)}/nodes`, jsonInit('POST', { kind: 'folder', parentId, title })),
  renameFolder: (id: string, title: string) => request<TreeNode>(`/folders/${id}`, jsonInit('PATCH', { title })),
  deleteFolder: (id: string) => request<void>(`/folders/${id}`, { method: 'DELETE' }),
}
