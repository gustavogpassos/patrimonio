import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { api, type Space, type TreeNode } from './api'

// What is open now: a space cover (nodeId = expanded folder or null) or a page (nodeId = page id).
export type Current = { spaceKey: string; nodeId: string | null }

type Shell = {
  spaces: Space[]
  root: boolean
  trees: Record<string, TreeNode[]>
  loadTree: (key: string) => void // no-op when already loaded or loading
  reloadTree: (key: string) => Promise<void>
  current: Current | null
  setCurrent: (c: Current | null) => void
}

const Ctx = createContext<Shell | null>(null)
export const useShell = () => {
  const s = useContext(Ctx)
  if (!s) throw new Error('useShell outside ShellProvider')
  return s
}

export function ShellProvider({ spaces, root, children }: { spaces: Space[]; root: boolean; children: ReactNode }) {
  const [trees, setTrees] = useState<Record<string, TreeNode[]>>({})
  const [current, setCurrent] = useState<Current | null>(null)
  const requested = useRef(new Set<string>())

  const reloadTree = useCallback(async (key: string) => {
    const nodes = await api.tree(key)
    setTrees((t) => ({ ...t, [key]: nodes }))
  }, [])
  const loadTree = useCallback(
    (key: string) => {
      if (requested.current.has(key)) return
      requested.current.add(key)
      reloadTree(key).catch(() => requested.current.delete(key))
    },
    [reloadTree],
  )

  return <Ctx value={{ spaces, root, trees, loadTree, reloadTree, current, setCurrent }}>{children}</Ctx>
}
