import { api, type Sector } from '@/lib/api'
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'

const controlClass =
  'mt-1.5 h-9 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 outline-none focus-visible:border-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-900/15'

const textAreaClass =
  'mt-1.5 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus-visible:border-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-900/15'

function Field({
  label,
  children,
  className = '',
}: {
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <label className={`block text-sm font-medium text-zinc-800 ${className}`}>
      {label}
      {children}
    </label>
  )
}

export function SetoresPage() {
  const [sectors, setSectors] = useState<Sector[]>([])
  const [canManage, setCanManage] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [editing, setEditing] = useState<Sector | null>(null)
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.listSectors(true)
      setSectors(data.sectors)
      setCanManage(data.canManage)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar setores.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function toggleActive(sector: Sector) {
    setError(null)
    setNotice(null)
    try {
      await api.saveSector({
        id: sector.id,
        name: sector.name,
        description: sector.description ?? '',
        active: !sector.active,
      })
      setNotice(sector.active ? 'Setor inativado.' : 'Setor reativado.')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar setor.')
    }
  }

  async function remove(sector: Sector) {
    if (!window.confirm(`Excluir o setor "${sector.name}"?`)) return
    setError(null)
    setNotice(null)
    try {
      await api.deleteSector(sector.id)
      setNotice('Setor excluído.')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir setor.')
    }
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-950">Setores</h1>
          <p className="mt-1 text-sm text-zinc-500">
            Setores atendidos pelos chamados.
          </p>
        </div>
        {canManage ? (
          <button
            type="button"
            onClick={() => {
              setEditing(null)
              setCreating(true)
            }}
            className="inline-flex h-9 items-center rounded-lg bg-zinc-900 px-3 text-sm font-medium text-white hover:bg-zinc-800"
          >
            Novo setor
          </button>
        ) : null}
      </header>

      {error ? (
        <p role="alert" className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      ) : null}
      {!canManage && !loading && !error ? (
        <p className="mt-4 text-sm text-zinc-500">
          Quem atende chamados cadastra e altera os setores.
        </p>
      ) : null}

      {loading ? (
        <p className="mt-6 text-sm text-zinc-500">Carregando setores…</p>
      ) : null}

      {!loading && sectors.length === 0 && !error ? (
        <p className="mt-4 rounded-xl border border-zinc-200 bg-white px-4 py-8 text-sm text-zinc-600">
          Nenhum setor cadastrado.
        </p>
      ) : null}

      {sectors.length > 0 ? (
        <div className="mt-4 overflow-x-auto rounded-xl border border-zinc-200 bg-white">
          <table className="w-full min-w-[32rem] border-collapse text-left text-sm">
            <thead className="bg-zinc-50 text-zinc-500">
              <tr>
                <th className="px-3 py-2 font-medium">Nome</th>
                <th className="px-3 py-2 font-medium">Descrição</th>
                <th className="px-3 py-2 font-medium">Situação</th>
                {canManage ? <th className="px-3 py-2 font-medium">Ações</th> : null}
              </tr>
            </thead>
            <tbody>
              {sectors.map((sector) => (
                <tr key={sector.id} className="border-t border-zinc-100">
                  <td className="px-3 py-2 font-medium text-zinc-950">{sector.name}</td>
                  <td className="px-3 py-2 text-zinc-600">{sector.description ?? '—'}</td>
                  <td className="px-3 py-2">
                    <span
                      className={
                        sector.active
                          ? 'inline-flex rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-medium text-white'
                          : 'inline-flex rounded-full bg-zinc-200 px-2 py-0.5 text-xs font-medium text-zinc-700'
                      }
                    >
                      {sector.active ? 'Ativo' : 'Inativo'}
                    </span>
                  </td>
                  {canManage ? (
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(sector)
                            setCreating(true)
                          }}
                          className="text-sm font-medium text-zinc-900 hover:underline"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleActive(sector)}
                          className="text-sm font-medium text-zinc-900 hover:underline"
                        >
                          {sector.active ? 'Inativar' : 'Reativar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void remove(sector)}
                          className="text-sm font-medium text-rose-700 hover:underline"
                        >
                          Excluir
                        </button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {creating ? (
        <SectorDialog
          sector={editing}
          onClose={() => setCreating(false)}
          onSaved={(message) => {
            setCreating(false)
            setNotice(message)
            void load()
          }}
        />
      ) : null}
    </main>
  )
}

function SectorDialog({
  sector,
  onClose,
  onSaved,
}: {
  sector: Sector | null
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const [name, setName] = useState(sector?.name ?? '')
  const [description, setDescription] = useState(sector?.description ?? '')
  const [active, setActive] = useState(sector?.active ?? true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && !submitting) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, submitting])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    const trimmed = name.trim()
    if (trimmed.length < 2) {
      setError('Informe o nome do setor.')
      return
    }
    setSubmitting(true)
    try {
      await api.saveSector({
        id: sector?.id,
        name: trimmed,
        description,
        active,
      })
      onSaved(sector ? 'Setor atualizado.' : 'Setor cadastrado.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar setor.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-zinc-950/40 p-4"
      onMouseDown={() => {
        if (!submitting) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sector-dialog-title"
        className="my-6 w-full max-w-lg rounded-xl bg-white p-5"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="sector-dialog-title" className="text-lg font-semibold text-zinc-950">
          {sector ? 'Editar setor' : 'Novo setor'}
        </h2>
        <form onSubmit={onSubmit} className="mt-4 grid gap-4">
          {error ? (
            <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
              {error}
            </p>
          ) : null}
          <Field label="Nome">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              autoFocus
              maxLength={80}
              className={controlClass}
            />
          </Field>
          <Field label="Descrição">
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={3}
              maxLength={500}
              className={textAreaClass}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm font-medium text-zinc-800">
            <input
              type="checkbox"
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
              className="size-4 rounded border-zinc-300"
            />
            Ativo
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="inline-flex h-9 items-center rounded-lg border border-zinc-300 px-3 text-sm font-medium text-zinc-800 hover:bg-zinc-100 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-9 items-center rounded-lg bg-zinc-900 px-3 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
            >
              {submitting ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
