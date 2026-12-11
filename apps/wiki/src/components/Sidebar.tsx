import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toRoute } from '../base-path'
import { useShell } from '../lib/shell'
import { ancestorIds, childrenOf, nodePath } from '../lib/tree'
import type { Space, TreeNode } from '../lib/api'
import { spaceBg } from '../lib/format'

function Arrow({ open, onClick, label }: { open: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" aria-expanded={open} aria-label={label} onClick={onClick} className="w-5 shrink-0 text-accent hover:text-accent-hover">
      {open ? '▾' : '▸'}
    </button>
  )
}

type Props = { spaceKey: string; nodes: TreeNode[]; parentId: string | null; expanded: Set<string>; toggle: (id: string) => void; currentId: string | null }

function Branch({ spaceKey, nodes, parentId, expanded, toggle, currentId }: Props) {
  return (
    <ul className="ml-3">
      {childrenOf(nodes, parentId).map((n) => (
        <li key={n.id}>
          <div className="flex items-center py-0.5">
            {n.kind === 'folder' ? (
              <>
                <Arrow open={expanded.has(n.id)} onClick={() => toggle(n.id)} label={`Expandir ${n.title}`} />
                <span className="truncate">{n.title}</span>
              </>
            ) : (
              <Link
                to={toRoute(nodePath(spaceKey, nodes, n))}
                className={`ml-3 truncate rounded-full px-2 py-0.5 hover:underline ${currentId === n.id ? 'bg-tint font-semibold text-accent' : ''}`}
              >
                {n.title}
              </Link>
            )}
          </div>
          {n.kind === 'folder' && expanded.has(n.id) && (
            <Branch spaceKey={spaceKey} nodes={nodes} parentId={n.id} expanded={expanded} toggle={toggle} currentId={currentId} />
          )}
        </li>
      ))}
    </ul>
  )
}

export function Sidebar({ open }: { open: boolean }) {
  const { spaces, trees, loadTree, current } = useShell()
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  // Open the space and the ancestors (folder itself included) of whatever is on screen.
  const currentKey = current?.spaceKey
  const currentNode = current?.nodeId ?? null
  const currentTree = currentKey ? trees[currentKey] : undefined
  useEffect(() => {
    if (!currentKey) return
    loadTree(currentKey)
  }, [currentKey, loadTree])
  useEffect(() => {
    if (!currentKey || !currentTree) return
    const ids = [currentKey, ...(currentNode ? [...ancestorIds(currentTree, currentNode), ...(currentTree.find((n) => n.id === currentNode)?.kind === 'folder' ? [currentNode] : [])] : [])]
    setExpanded((prev) => (ids.every((i) => prev.has(i)) ? prev : new Set([...prev, ...ids])))
  }, [currentKey, currentNode, currentTree])

  const toggle = (id: string) => setExpanded((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const toggleSpace = (key: string) => {
    loadTree(key)
    toggle(key)
  }

  const home = spaces.find((s) => s.key === 'home')
  const ordered: Space[] = [...(home ? [home] : []), ...spaces.filter((s) => s.key !== 'home')]

  return (
    <nav aria-label="Espaços" className={`${open ? 'block' : 'hidden'} w-full shrink-0 overflow-y-auto py-2 pr-3 pl-4 text-sm text-[#3c4043] md:block md:w-64`}>
      <p className="pb-2 pl-1 text-xs font-semibold tracking-[0.06em] text-[#5f6368] uppercase">Espaços</p>
      <ul>
        {ordered.map((s) => (
          <li key={s.key} className="py-0.5">
            <div className="flex items-center">
              <Arrow open={expanded.has(s.key)} onClick={() => toggleSpace(s.key)} label={`Expandir ${s.name}`} />
              <span className={`mr-2 inline-block h-2.5 w-2.5 shrink-0 rounded-full ${spaceBg(s.color)}`} />
              <Link to={`/${s.key}`} className="truncate font-medium hover:underline">
                {s.name}
              </Link>
            </div>
            {expanded.has(s.key) && trees[s.key] && (
              <Branch spaceKey={s.key} nodes={trees[s.key]!} parentId={null} expanded={expanded} toggle={toggle} currentId={currentKey === s.key ? currentNode : null} />
            )}
          </li>
        ))}
      </ul>
    </nav>
  )
}
