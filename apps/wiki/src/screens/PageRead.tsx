import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toRoute } from '../base-path'
import { api, type PageData } from '../lib/api'
import { LOAD_FAILED_TEXT, useLoadFailure } from '../lib/loadFailure'
import { formatDate, PAGE_TYPE_LABEL, spaceBg } from '../lib/format'
import { useShell } from '../lib/shell'

export function PageRead({ pageId }: { pageId: string }) {
  const [page, setPage] = useState<PageData | null>(null)
  const { spaces, setCurrent } = useShell()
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

  return (
    <article>
      <h1 className="text-2xl font-semibold">{page.title}</h1>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-stone-600">
        <span className={`rounded px-2 py-0.5 text-white ${spaceBg(page.spaceColor)}`}>{page.spaceName}</span>
        <span>{PAGE_TYPE_LABEL[page.pageType] ?? page.pageType}</span>
        <span>Criado em {formatDate(page.createdAt)}</span>
        <span>Atualizado em {formatDate(page.updatedAt)}</span>
        <span>Por {page.updatedByName}</span>
      </div>
      <div className="mt-3 flex gap-2">
        {hasFiles && (
          <button
            type="button"
            className="rounded border border-stone-300 px-3 py-1 text-sm hover:bg-stone-100"
            onClick={() => document.getElementById('anexos')?.scrollIntoView({ behavior: 'smooth' })}
          >
            Anexos
          </button>
        )}
        {canEdit && (
          <Link to={`${toRoute(page.path)}?editar=1`} className="rounded border border-stone-300 px-3 py-1 text-sm hover:bg-stone-100">
            Editar
          </Link>
        )}
      </div>

      <div className="page-body mt-6" dangerouslySetInnerHTML={{ __html: page.bodyHtml }} />

      {hasFiles && (
        <section id="anexos" className="mt-10 border-t border-stone-200 pt-4">
          <h2 className="text-lg font-semibold">Anexos</h2>
          <ul className="mt-2 list-disc pl-6">
            {page.attachments.map((f) => (
              <li key={f.id}>
                <a href={`/wiki/api/files/${f.id}`} className="text-blue-800 hover:underline">{f.originalName}</a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  )
}
