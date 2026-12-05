import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { toRoute } from '../base-path'
import { useToast } from '../components/Toast'
import { api, type Space, type TreeNode } from '../lib/api'
import { spaceBg } from '../lib/format'
import { useShell } from '../lib/shell'
import { childrenOf, nodePath } from '../lib/tree'

const btn = 'rounded border border-stone-300 px-2 py-0.5 text-xs hover:bg-stone-100'

type Actions = { space: Space; nodes: TreeNode[]; run: (fn: () => Promise<unknown>) => void }

function NewLinks({ spaceKey, folderId }: { spaceKey: string; folderId: string | null }) {
  const base = `/${spaceKey}?nova=1`
  return <Link to={folderId ? `${base}&pasta=${folderId}` : base} className={btn}>Nova página</Link>
}

function NewFolder({ a, parentId }: { a: Actions; parentId: string | null }) {
  const create = () => {
    const title = window.prompt('Nome da pasta')
    if (title === null) return
    a.run(() => api.createFolder(a.space.key, parentId, title))
  }
  return <button type="button" className={btn} onClick={create}>Nova pasta</button>
}

function Rows({ a, parentId, expand }: { a: Actions; parentId: string | null; expand: string | null }) {
  const items = childrenOf(a.nodes, parentId)
  if (items.length === 0) return null
  return (
    <ul className={parentId ? 'ml-6 border-l border-stone-200 pl-3' : ''}>
      {items.map((n) => (
        <li key={n.id} className="py-1">
          {n.kind === 'page' ? (
            <Link to={toRoute(nodePath(a.space.key, a.nodes, n))} className="text-blue-800 hover:underline">{n.title}</Link>
          ) : (
            <>
              <div className={`flex flex-wrap items-center gap-2 ${expand === n.id ? 'font-semibold' : ''}`}>
                <span>{n.title}</span>
                {a.space.canEdit && (
                  <>
                    <NewLinks spaceKey={a.space.key} folderId={n.id} />
                    <NewFolder a={a} parentId={n.id} />
                    <button
                      type="button"
                      className={btn}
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
                        className={btn}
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

  return (
    <article>
      <h1 className="text-2xl font-semibold">{space.name}</h1>
      {space.description && <p className="mt-2 text-stone-700">{space.description}</p>}
      {root && (
        <Link to={`/espacos?espaco=${space.key}`} className={`${btn} mt-2 inline-block`}>Gerenciar espaço</Link>
      )}

      {space.key === 'home' && (
        <ul className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {spaces.filter((s) => s.key !== 'home').map((s) => (
            <li key={s.key}>
              <Link to={`/${s.key}`} className="block overflow-hidden rounded border border-stone-200 hover:shadow">
                <span className={`block h-2 ${spaceBg(s.color)}`} />
                <span className="block p-3">
                  <span className="block font-medium">{s.name}</span>
                  {s.description && <span className="mt-1 block text-sm text-stone-600">{s.description}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-6">
        {space.canEdit && (
          <div className="mb-3 flex gap-2">
            <NewLinks spaceKey={space.key} folderId={null} />
            <NewFolder a={a} parentId={null} />
          </div>
        )}
        {nodes && <Rows a={a} parentId={null} expand={expandFolderId} />}
      </div>
    </article>
  )
}
