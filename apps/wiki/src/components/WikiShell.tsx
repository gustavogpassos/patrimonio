import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { BASE_PATH, toRoute } from '../base-path'
import { useShell } from '../lib/shell'
import { ancestorIds, childrenOf, nodePath } from '../lib/tree'
import type { Space, TreeNode } from '../lib/api'
import { Shell, type ShellItem } from '../shell/Shell'
import { Icon } from './Icon'
import { Search } from './Search'

// Tree rows indent 16px per level under the space name. Literal classes so Tailwind generates them.
const INDENT = ['pl-12', 'pl-16', 'pl-20', 'pl-24', 'pl-28', 'pl-32']
const indent = (depth: number) => INDENT[Math.min(depth, INDENT.length - 1)]
const row = 'flex h-10 w-full items-center gap-3 rounded-r-full pr-4 text-left text-sm'
const hover = 'hover:bg-[rgb(60_64_67/0.08)]'

// A new page lands in the open folder, or next to the open page.
function newPageRoute(spaceKey: string, nodes: TreeNode[] | undefined, nodeId: string | null): string {
  const node = nodes?.find((n) => n.id === nodeId)
  const folderId = node?.kind === 'folder' ? node.id : (node?.parentId ?? null)
  return folderId ? `/${spaceKey}?nova=1&pasta=${folderId}` : `/${spaceKey}?nova=1`
}

type BranchProps = {
  spaceKey: string
  nodes: TreeNode[]
  parentId: string | null
  depth: number
  expanded: Set<string>
  toggle: (id: string) => void
  currentId: string | null
}

function Branch({ spaceKey, nodes, parentId, depth, expanded, toggle, currentId }: BranchProps) {
  return (
    <ul>
      {childrenOf(nodes, parentId).map((n) => (
        <li key={n.id}>
          {n.kind === 'folder' ? (
            <button
              type="button"
              aria-expanded={expanded.has(n.id)}
              onClick={() => toggle(n.id)}
              className={`${row} ${indent(depth)} text-[#3c4043] ${hover}`}
            >
              <span className="text-brand"><Icon name="folder" /></span>
              <span className="truncate">{n.title}</span>
            </button>
          ) : (
            <Link
              to={toRoute(nodePath(spaceKey, nodes, n))}
              aria-current={currentId === n.id ? 'page' : undefined}
              className={`${row} ${indent(depth)} ${currentId === n.id ? 'bg-tint font-semibold text-brand' : `text-[#3c4043] ${hover}`}`}
            >
              <span className="text-brand"><Icon name="page" /></span>
              <span className="truncate">{n.title}</span>
            </Link>
          )}
          {n.kind === 'folder' && expanded.has(n.id) && (
            <Branch
              spaceKey={spaceKey}
              nodes={nodes}
              parentId={n.id}
              depth={depth + 1}
              expanded={expanded}
              toggle={toggle}
              currentId={currentId}
            />
          )}
        </li>
      ))}
    </ul>
  )
}

// The shared shell, filled with the Wiki's spaces and the tree of the open space.
export function WikiShell({ children }: { children: ReactNode }) {
  const { spaces, root, trees, loadTree, current } = useShell()
  const navigate = useNavigate()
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

  const home = spaces.find((s) => s.key === 'home')
  const ordered: Space[] = [...(home ? [home] : []), ...spaces.filter((s) => s.key !== 'home')]
  const currentSpace = spaces.find((s) => s.key === currentKey)
  const newPage = currentSpace?.canEdit ? newPageRoute(currentSpace.key, currentTree, currentNode) : null
  const onPage = currentTree?.find((n) => n.id === currentNode)?.kind === 'page'

  const items: ShellItem[] = ordered.map((s) => {
    const tree = trees[s.key]
    return {
      label: s.name,
      href: `${BASE_PATH}/${s.key}`,
      go: () => navigate(`/${s.key}`),
      icon: <Icon name="folder" size={18} />,
      active: s.key === currentKey && !onPage,
      children: expanded.has(s.key) && tree ? (
        <Branch
          spaceKey={s.key}
          nodes={tree}
          parentId={null}
          depth={0}
          expanded={expanded}
          toggle={toggle}
          currentId={s.key === currentKey ? currentNode : null}
        />
      ) : undefined,
    }
  })

  return (
    <Shell
      app="wiki"
      name="Wiki"
      primary={newPage ? { label: 'Nova página', href: `${BASE_PATH}${newPage}`, go: () => navigate(newPage), shortcut: 'n' } : undefined}
      heading="Espaços"
      items={items}
      actions={root ? [{ label: 'Novo espaço', icon: <Icon name="plus" size={18} />, run: () => navigate('/espacos') }] : undefined}
      top={
        <header className="flex justify-center px-4 py-3">
          <Search />
        </header>
      }
    >
      {children}
    </Shell>
  )
}
