import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { toRoute } from '../base-path'
import { Editor, useWikiEditor } from '../components/Editor'
import { SAVE_FIRST_TEXT, useToast } from '../components/Toast'
import { LOAD_FAILED_TEXT, useLoadFailure } from '../lib/loadFailure'
import { api, type PageData, type Revision, type TreeNode } from '../lib/api'
import { formatDate, PAGE_TYPE_LABEL } from '../lib/format'
import { useShell } from '../lib/shell'
import { ancestorIds } from '../lib/tree'
import { Cover } from './Cover'
import { canUpload, discardNeedsConfirm, moveDestinations, moveNeedsConfirm, type EditSnapshot } from './editorLogic'
import { PageRead } from './PageRead'

// edit: page URL + `?editar=1`; new: cover URL (space or folder) + `?nova=1` and optional `&pasta=<folderId>`.
export type EditorTarget = { mode: 'edit'; pageId: string } | { mode: 'new'; spaceKey: string; folderId: string | null }

const btn = 'rounded border border-stone-300 px-3 py-1 text-sm hover:bg-stone-100'
const folderLabel = (nodes: TreeNode[], f: TreeNode) =>
  [...ancestorIds(nodes, f.id).reverse().map((id) => nodes.find((n) => n.id === id)?.title ?? ''), f.title].join(' / ')

export function PageEdit(target: EditorTarget) {
  const { spaces } = useShell()
  const { failed, fail } = useLoadFailure()
  const [page, setPage] = useState<PageData | null>(null)
  const pageId = target.mode === 'edit' ? target.pageId : null

  useEffect(() => {
    if (!pageId) return
    let stale = false
    api.page(pageId).then((p) => !stale && setPage(p)).catch((err) => !stale && fail(err))
    return () => {
      stale = true
    }
  }, [pageId, fail])

  const spaceKey = target.mode === 'new' ? target.spaceKey : page?.spaceKey
  if (failed) return <p>{LOAD_FAILED_TEXT}</p>
  if (target.mode === 'edit' && !page) return null
  // Without canEdit the editing URL shows the normal read view (R18).
  if (!spaces.find((s) => s.key === spaceKey)?.canEdit) {
    return target.mode === 'edit' ? <PageRead pageId={target.pageId} /> : <Cover spaceKey={target.spaceKey} expandFolderId={target.folderId} />
  }
  return <EditForm key={pageId ?? 'new'} page={page} spaceKey={spaceKey!} folderId={target.mode === 'new' ? target.folderId : null} />
}

function EditForm({ page, spaceKey, folderId }: { page: PageData | null; spaceKey: string; folderId: string | null }) {
  const { spaces, trees, loadTree, reloadTree } = useShell()
  const toast = useToast()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const pageId = page?.id ?? null

  const [title, setTitle] = useState(page?.title ?? '')
  const [pageType, setPageType] = useState(page?.pageType ?? '')
  const [attachments, setAttachments] = useState(page?.attachments ?? [])
  const [revisions, setRevisions] = useState<Revision[]>([])
  const [moveTo, setMoveTo] = useState('')
  const [busy, setBusy] = useState(false)
  const initial = useRef<EditSnapshot | null>(null)

  const editor = useWikiEditor({
    initialHtml: page?.bodyHtml ?? '',
    pageId,
    onCreate: (html) => {
      initial.current = { title: page?.title ?? '', pageType: page?.pageType ?? '', html }
    },
  })

  // Browser prompt when leaving the page with unsaved changes.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const current = { title, pageType, html: editor?.getHTML() ?? '' }
      if (initial.current && discardNeedsConfirm(initial.current, current)) event.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [title, pageType, editor])

  const destinations = moveDestinations(spaces)
  useEffect(() => {
    if (pageId) destinations.forEach((s) => loadTree(s.key))
  }, [pageId, destinations.length])

  useEffect(() => {
    if (!pageId) return
    let stale = false
    api.revisions(pageId).then((r) => !stale && setRevisions(r)).catch(toast.showError)
    return () => {
      stale = true
    }
  }, [pageId, toast.showError])

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } catch (err) {
      toast.showError(err)
    } finally {
      setBusy(false)
    }
  }

  const save = () =>
    run(async () => {
      const body = editor.getHTML()
      const saved = page
        ? await api.savePage(page.id, { title, pageType, body })
        : await api.createPage(spaceKey, { parentId: folderId, title, pageType, body })
      await reloadTree(spaceKey).catch(() => {})
      navigate(toRoute(saved.path))
    })

  // True when there are unsaved edits and the user declines to throw them away.
  const keepEdits = () => {
    const current = { title, pageType, html: editor.getHTML() }
    return discardNeedsConfirm(initial.current ?? current, current) && !window.confirm('Descartar alterações?')
  }

  const discard = () => {
    if (keepEdits()) return
    navigate(page ? toRoute(page.path) : { pathname }) // new page: the cover URL without the query
  }

  const move = () =>
    run(async () => {
      if (!page || !moveTo) return
      const [spaceId, parentId] = moveTo.split(':')
      const dest = spaces.find((s) => s.id === spaceId)
      if (!dest) return
      if (keepEdits()) return
      if (moveNeedsConfirm(page.spaceId, spaceId) && !window.confirm(`Mover para ${dest.name}?`)) return
      const moved = await api.movePage(page.id, spaceId, parentId || null)
      await Promise.all([reloadTree(page.spaceKey), reloadTree(dest.key)]).catch(() => {})
      navigate(`${toRoute(moved.path)}?editar=1`)
    })

  const republish = (revId: string) =>
    run(async () => {
      if (!page || keepEdits()) return
      const restored = await api.restore(page.id, revId)
      navigate(toRoute(restored.path))
    })

  const remove = () =>
    run(async () => {
      if (!page || !window.confirm('Apagar esta página?')) return
      await api.deletePage(page.id)
      await reloadTree(spaceKey).catch(() => {})
      navigate(`/${spaceKey}`)
    })

  const upload = (file: File | undefined) =>
    run(async () => {
      if (!file || !canUpload(pageId)) return
      const f = await api.uploadFile(pageId, 'attachment', file)
      setAttachments((a) => [...a, { id: f.id, originalName: f.originalName, byteSize: f.byteSize }])
    })

  const removeAttachment = (fileId: string) =>
    run(async () => {
      if (!pageId || !window.confirm('Remover este anexo?')) return
      await api.deleteFile(pageId, fileId)
      setAttachments((a) => a.filter((f) => f.id !== fileId))
    })

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="flex-1 text-sm">
          Título
          <input className="mt-1 block w-full rounded border border-stone-300 px-2 py-1" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="text-sm">
          Tipo
          <select className="mt-1 block w-full rounded border border-stone-300 px-2 py-1" value={pageType} onChange={(e) => setPageType(e.target.value)}>
            {!page && <option value="">Escolha um tipo</option>}
            {Object.entries(PAGE_TYPE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <Editor editor={editor} />

      <section className="text-sm">
        <h2 className="font-semibold">Anexos</h2>
        <div>
          <input
            type="file"
            aria-label="Adicionar anexo"
            className="mt-1"
            disabled={!canUpload(pageId) || busy}
            onChange={(e) => {
              const input = e.target
              void upload(input.files?.[0]).then(() => (input.value = ''))
            }}
          />
          {!canUpload(pageId) && <p className="mt-1 text-stone-600">{SAVE_FIRST_TEXT}</p>}
        </div>
        <ul className="mt-2 space-y-1">
          {attachments.map((f) => (
            <li key={f.id} className="flex items-center gap-2">
              <span>{f.originalName}</span>
              <button type="button" className={btn} disabled={busy} onClick={() => removeAttachment(f.id)}>
                Remover
              </button>
            </li>
          ))}
        </ul>
      </section>

      {page && (
        <section className="text-sm">
          <h2 className="font-semibold">Mover</h2>
          <div className="mt-1 flex gap-2">
            <select aria-label="Destino" className="rounded border border-stone-300 px-2 py-1" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
              <option value="">Escolha o destino</option>
              {destinations.map((s) => (
                <optgroup key={s.id} label={s.name}>
                  <option value={`${s.id}:`}>raiz</option>
                  {(trees[s.key] ?? [])
                    .filter((n) => n.kind === 'folder')
                    .map((f) => (
                      <option key={f.id} value={`${s.id}:${f.id}`}>
                        {folderLabel(trees[s.key], f)}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <button type="button" className={btn} disabled={busy || !moveTo} onClick={move}>
              Mover
            </button>
          </div>
        </section>
      )}

      {page && (
        <section className="text-sm">
          <h2 className="font-semibold">Histórico</h2>
          <ul className="mt-1 space-y-1">
            {revisions.map((r) => (
              <li key={r.id} className="flex items-center gap-2">
                <span>
                  {formatDate(r.createdAt)} - {r.editorName}
                </span>
                <button type="button" className={btn} disabled={busy} onClick={() => republish(r.id)}>
                  Republicar
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex gap-2 border-t border-stone-200 pt-4">
        <button type="button" className="rounded bg-accent px-4 py-1 text-sm text-white hover:bg-accent-hover disabled:opacity-50" disabled={busy} onClick={save}>
          Salvar
        </button>
        <button type="button" className={btn} onClick={discard}>
          Descartar
        </button>
        {page && (
          <button type="button" className={`${btn} ml-auto text-red-700`} disabled={busy} onClick={remove}>
            Apagar
          </button>
        )}
      </div>
    </div>
  )
}
