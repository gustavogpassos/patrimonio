import type { TreeNode } from './api'

export const childrenOf = (nodes: TreeNode[], parentId: string | null) => nodes.filter((n) => n.parentId === parentId)

// `id` itself first is not included; walks parentId up to the root. Cycles cannot happen (API tree).
export function ancestorIds(nodes: TreeNode[], id: string): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const out: string[] = []
  for (let p = byId.get(id)?.parentId; p; p = byId.get(p)?.parentId) out.push(p)
  return out
}

// "/wiki/{key}/{folder slugs...}/{slug}"
export function nodePath(spaceKey: string, nodes: TreeNode[], node: TreeNode): string {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const slugs = [node.slug]
  for (let p = node.parentId; p; p = byId.get(p)?.parentId ?? null) {
    const parent = byId.get(p)
    if (!parent) break
    slugs.unshift(parent.slug)
  }
  return `/wiki/${spaceKey}/${slugs.join('/')}`
}
