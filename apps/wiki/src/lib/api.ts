import { BASE_PATH } from '../base-path'
import type { ResolveResult } from '../screens/coverRedirect'

export type Space = { id: string; key: string; name: string; color: string; description: string; canEdit: boolean }
export type AdminSpace = Omit<Space, 'canEdit'> & { readGroup: string; editGroup: string }
export type DirUser = { id: string; login: string; name: string }
export type SpaceMember = { userId: string; login: string; name: string; canEdit: boolean }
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
export type Revision = { id: string; createdAt: string; editorName: string }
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
  const { pathname, search } = window.location
  window.location.href = `/auth/entrar?next=${encodeURIComponent(pathname + search)}`
}

// A 401 on a write must not navigate away: the editor would lose unsaved work (R20).
export const shouldRedirectOn401 = (method: string | undefined) => (method ?? 'GET').toUpperCase() === 'GET'

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_PATH}/api${path}`, init)
  if (res.status === 401) {
    if (!shouldRedirectOn401(init?.method)) throw new ApiError(401, 'nao-autenticado')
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
  session: () => request<{ id: string; login: string; name: string; root: boolean }>('/session'),
  spaces: () => request<Space[]>('/spaces'),
  tree: (key: string) => request<{ nodes: TreeNode[] }>(`/spaces/${encodeURIComponent(key)}/tree`).then((r) => r.nodes),
  resolve: (path: string) => request<ResolveResult>(`/resolve?path=${encodeURIComponent(path)}`),
  page: (id: string) => request<PageData>(`/pages/${id}`),
  search: (q: string) => request<{ results: SearchHit[] }>(`/search?q=${encodeURIComponent(q)}`).then((r) => r.results),
  createFolder: (key: string, parentId: string | null, title: string) =>
    request<TreeNode>(`/spaces/${encodeURIComponent(key)}/nodes`, jsonInit('POST', { kind: 'folder', parentId, title })),
  renameFolder: (id: string, title: string) => request<TreeNode>(`/folders/${id}`, jsonInit('PATCH', { title })),
  deleteFolder: (id: string) => request<void>(`/folders/${id}`, { method: 'DELETE' }),
  createPage: (key: string, data: { parentId: string | null; title: string; pageType: string; body: string }) =>
    request<PageData>(`/spaces/${encodeURIComponent(key)}/nodes`, jsonInit('POST', { kind: 'page', ...data })),
  savePage: (id: string, data: { title: string; pageType: string; body: string }) =>
    request<PageData>(`/pages/${id}`, jsonInit('PATCH', data)),
  deletePage: (id: string) => request<void>(`/pages/${id}`, { method: 'DELETE' }),
  movePage: (id: string, spaceId: string, parentId: string | null) =>
    request<PageData>(`/pages/${id}/move`, jsonInit('POST', { spaceId, parentId })),
  revisions: (id: string) => request<{ revisions: Revision[] }>(`/pages/${id}/revisions`).then((r) => r.revisions),
  restore: (id: string, revId: string) => request<PageData>(`/pages/${id}/revisions/${revId}/restore`, { method: 'POST' }),
  uploadFile: (id: string, role: 'image' | 'attachment', file: File) => {
    const form = new FormData()
    form.set('role', role)
    form.set('file', file)
    return request<{ id: string; role: string; originalName: string; byteSize: number; url: string }>(`/pages/${id}/files`, {
      method: 'POST',
      body: form,
    })
  },
  adminSpaces: () => request<AdminSpace[]>('/admin/spaces'),
  createSpace: (data: { key: string; name: string; color: string; description: string }) =>
    request<AdminSpace>('/admin/spaces', jsonInit('POST', data)),
  updateSpace: (id: string, data: { name?: string; color: string; description: string }) =>
    request<AdminSpace>(`/admin/spaces/${id}`, jsonInit('PATCH', data)),
  adminUsers: () => request<DirUser[]>('/admin/users'),
  members: (id: string) => request<SpaceMember[]>(`/admin/spaces/${id}/members`),
  setMember: (id: string, userId: string, canEdit: boolean) =>
    request<void>(`/admin/spaces/${id}/members/${encodeURIComponent(userId)}`, jsonInit('PUT', { canEdit })),
  removeMember: (id: string, userId: string) =>
    request<void>(`/admin/spaces/${id}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' }),
  deleteFile: (id: string, fileId: string) => request<void>(`/pages/${id}/files/${fileId}`, { method: 'DELETE' }),
}
