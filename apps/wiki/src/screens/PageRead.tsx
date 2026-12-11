import { Fragment, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toRoute } from '../base-path'
import { Icon } from '../components/Icon'
import { api, type PageData, type TreeNode } from '../lib/api'
import { LOAD_FAILED_TEXT, useLoadFailure } from '../lib/loadFailure'
import { formatDate, PAGE_TYPE_LABEL } from '../lib/format'
import { useShell } from '../lib/shell'
import { ancestorIds, nodePath } from '../lib/tree'
import { btnOutline, btnSolid } from '../lib/ui'

export function PageRead({ pageId }: { pageId: string }) {
  const [page, setPage] = useState<PageData | null>(null)
  const { spaces, trees, setCurrent } = useShell()
  const { failed, fail, reset } = useLoadFailure()

  useEffect(() => {
    let stale = false
    setPage(null)
    reset()
    api.page(pageId).then((p) => {
      if (stale) return
      setPage(p)
      setCurrent({ spaceKey: p.spaceKey, nodeId: p.id })
    }).catch((err) => !stale && fail(err))
    return () => {
      stale = true
    }
  }, [pageId, setCurrent, fail, reset])

  if (failed) return <p>{LOAD_FAILED_TEXT}</p>
  if (!page) return null
  const canEdit = spaces.find((s) => s.key === page.spaceKey)?.canEdit ?? false
  const hasFiles = page.attachments.length > 0
  // Breadcrumb folders come from the sidebar's tree; until it loads only the space shows.
  const nodes = trees[page.spaceKey] ?? []
  const folders = ancestorIds(nodes, page.id)
    .reverse()
    .map((id) => nodes.find((n) => n.id === id))
    .filter((n): n is TreeNode => n !== undefined)

  return (
    <article>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2.5">
          <nav aria-label="Caminho" className="flex flex-wrap items-center gap-2 text-sm text-[#5f6368]">
            <Link to={`/${page.spaceKey}`} className="font-medium text-accent hover:text-accent-hover">{page.spaceName}</Link>
            {folders.map((f) => (
              <Fragment key={f.id}>
                <span aria-hidden="true">›</span>
                <Link to={toRoute(nodePath(page.spaceKey, nodes, f))} className="hover:text-accent">{f.title}</Link>
              </Fragment>
            ))}
          </nav>
          <h1 className="text-[30px] font-semibold tracking-[-0.01em]">{page.title}</h1>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-[#5f6368]">
            <span>{PAGE_TYPE_LABEL[page.pageType] ?? page.pageType}</span>
            <span>Criada em {formatDate(page.createdAt)}</span>
            <span>Atualizada em {formatDate(page.updatedAt)} por {page.updatedByName}</span>
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          {hasFiles && (
            <button
              type="button"
              className={btnOutline}
              onClick={() => document.getElementById('anexos')?.scrollIntoView({ behavior: 'smooth' })}
            >
              Anexos
            </button>
          )}
          {canEdit && (
            <Link to={`${toRoute(page.path)}?editar=1`} className={btnSolid}>
              <Icon name="pencil" />
              Editar
            </Link>
          )}
        </div>
      </div>

      <div className="my-5 h-px bg-[#eef0f2]" />

      <div className="page-body max-w-[720px]" dangerouslySetInnerHTML={{ __html: page.bodyHtml }} />

      {hasFiles && (
        <section id="anexos" className="mt-10 max-w-[720px]">
          <h2 className="mb-3 text-base font-semibold">Anexos</h2>
          <ul className="flex flex-col gap-2">
            {page.attachments.map((f) => (
              <li key={f.id} className="flex h-[52px] items-center gap-3.5 rounded-xl border border-[#e3e5e8] px-4">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-tint text-accent"><Icon name="clip" /></span>
                <span className="min-w-0 flex-1 truncate text-sm">{f.originalName}</span>
                <a href={`/wiki/api/files/${f.id}`} className="text-sm font-medium text-accent hover:text-accent-hover">Baixar</a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  )
}
