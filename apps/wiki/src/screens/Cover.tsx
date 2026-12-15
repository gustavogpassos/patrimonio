import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { toRoute } from '../base-path'
import { Icon } from '../components/Icon'
import { useToast } from '../components/Toast'
import { api, type Space, type TreeNode } from '../lib/api'
import { spaceBg } from '../lib/format'
import { useShell } from '../lib/shell'
import { childrenOf, nodePath } from '../lib/tree'
import { btnOutline, btnSmall, btnSolid } from '../lib/ui'

type Actions = { space: Space; nodes: TreeNode[]; run: (fn: () => Promise<unknown>) => void }

function NewPage({ spaceKey, folderId, solid }: { spaceKey: string; folderId: string | null; solid: boolean }) {
  const base = `/${spaceKey}?nova=1`
  return (
    <Link to={folderId ? `${base}&pasta=${folderId}` : base} className={solid ? btnSolid : btnSmall}>
      {solid && <Icon name="plus" />}
      Nova página
    </Link>
  )
}

function NewFolder({ a, parentId, className }: { a: Actions; parentId: string | null; className: string }) {
  const create = () => {
    const title = window.prompt('Nome da pasta')
    if (title === null) return
    a.run(() => api.createFolder(a.space.key, parentId, title))
  }
  return <button type="button" className={className} onClick={create}>Nova pasta</button>
}

function Rows({ a, parentId, expand }: { a: Actions; parentId: string | null; expand: string | null }) {
  const items = childrenOf(a.nodes, parentId)
  if (items.length === 0) return null
  return (
    <ul className={parentId ? 'ml-2 border-l border-[#e3e5e8] pl-5' : ''}>
      {items.map((n) => (
        <li key={n.id} className="py-1.5">
          {n.kind === 'page' ? (
            <Link to={toRoute(nodePath(a.space.key, a.nodes, n))} className="inline-flex items-center gap-2 text-accent hover:text-accent-hover hover:underline">
              <Icon name="page" />
              {n.title}
            </Link>
          ) : (
            <>
              <div className={`flex flex-wrap items-center gap-2 ${expand === n.id ? 'font-semibold' : ''}`}>
                <span className="inline-flex items-center gap-2 text-[#3c4043]">
                  <span className="text-accent"><Icon name="folder" /></span>
                  {n.title}
                </span>
                {a.space.canEdit && (
                  <>
                    <NewPage spaceKey={a.space.key} folderId={n.id} solid={false} />
                    <NewFolder a={a} parentId={n.id} className={btnSmall} />
                    <button
                      type="button"
                      className={btnSmall}
                      onClick={() => {
                        const title = window.prompt('Novo nome da pasta', n.title)
                        if (title !== null) a.run(() => api.renameFolder(n.id, title))
                      }}
                    >
                      Renomear
                    </button>
                    {childrenOf(a.nodes, n.id).length === 0 && (
                      <button
                        type="button"
                        className={btnSmall}
                        onClick={() => window.confirm('Apagar esta pasta?') && a.run(() => api.deleteFolder(n.id))}
                      >
                        Apagar
                      </button>
                    )}
                  </>
                )}
              </div>
              <Rows a={a} parentId={n.id} expand={expand} />
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

export function Cover({ spaceKey, expandFolderId }: { spaceKey: string; expandFolderId: string | null }) {
  const { spaces, root, trees, loadTree, reloadTree, setCurrent } = useShell()
  const toast = useToast()
  const space = spaces.find((s) => s.key === spaceKey)
  const nodes = trees[spaceKey]

  useEffect(() => {
    loadTree(spaceKey)
    setCurrent({ spaceKey, nodeId: expandFolderId })
  }, [spaceKey, expandFolderId, loadTree, setCurrent])

  if (!space) return null
  const run = (fn: () => Promise<unknown>) => {
    fn().then(() => reloadTree(spaceKey)).catch(toast.showError)
  }
  const a: Actions = { space, nodes: nodes ?? [], run }
  const others = spaces.filter((s) => s.key !== 'home')

  return (
    <article>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[30px] font-semibold tracking-[-0.01em]">{space.name}</h1>
          {space.description && <p className="mt-2 text-[#5f6368]">{space.description}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {space.canEdit && <NewFolder a={a} parentId={null} className={btnOutline} />}
          {root && (
            <Link to={`/espacos?espaco=${space.key}`} className={btnOutline}>Gerenciar espaço</Link>
          )}
          {space.canEdit && <NewPage spaceKey={space.key} folderId={null} solid />}
        </div>
      </div>

      <div className="my-5 h-px bg-[#eef0f2]" />

      {space.key === 'home' && (
        others.length === 0 ? (
          <p className="mb-6 text-[#5f6368]">Nenhum outro espaço criado ainda.</p>
        ) : (
          <ul className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {others.map((s) => (
              <li key={s.key}>
                <Link to={`/${s.key}`} className="block overflow-hidden rounded-xl border border-[#e3e5e8] hover:bg-[rgb(60_64_67/0.04)]">
                  <span className={`block h-1.5 ${spaceBg(s.color)}`} />
                  <span className="flex items-start gap-3 p-4">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-tint text-accent"><Icon name="folder" /></span>
                    <span className="min-w-0">
                      <span className="block font-medium text-[#1d2026]">{s.name}</span>
                      {s.description && <span className="mt-1 block text-sm text-[#5f6368]">{s.description}</span>}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )
      )}

      {nodes && nodes.length === 0 && space.key !== 'home' && (
        <p className="text-[#5f6368]">Este espaço ainda não tem páginas.</p>
      )}
      {nodes && <Rows a={a} parentId={null} expand={expandFolderId} />}
    </article>
  )
}
