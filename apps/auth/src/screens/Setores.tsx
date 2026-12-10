import { useCallback, useEffect, useState } from 'react'
import { api, messageFor, type Setor } from '../lib/api'
import { btn, btnPrimary, ErrorText, Field, input } from '../lib/ui'

export default function Setores() {
  const [list, setList] = useState<Setor[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [key, setKey] = useState('')
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<{ key: string; name: string } | null>(null)

  const load = useCallback(() => api.setores().then(setList).catch((e) => setError(messageFor(e))), [])
  useEffect(() => {
    void load()
  }, [load])

  // Runs a mutation, then reloads; shows the error text otherwise.
  const act = async (fn: () => Promise<unknown>) => {
    setError(null)
    try {
      await fn()
      await load()
      return true
    } catch (e) {
      setError(messageFor(e))
      return false
    }
  }

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    if (await act(() => api.createSetor(key, name))) {
      setKey('')
      setName('')
    }
  }
  const rename = async (e: React.FormEvent) => {
    e.preventDefault()
    if (editing && (await act(() => api.renameSetor(editing.key, editing.name)))) setEditing(null)
  }

  return (
    <div className="space-y-6">
      <form onSubmit={create} className="flex flex-wrap items-end gap-3 rounded border border-stone-200 p-4">
        <Field label="Chave">
          <input className={input} value={key} onChange={(e) => setKey(e.target.value)} required />
        </Field>
        <Field label="Nome">
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} required />
        </Field>
        <button className={btnPrimary}>Criar setor</button>
      </form>
      <ErrorText text={error} />
      <table className="w-full text-left text-sm">
        <thead className="border-b border-stone-200 text-stone-600">
          <tr>
            <th className="py-2">Nome</th>
            <th>Chave</th>
            <th>Usuários</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list?.map((s) => (
            <tr key={s.key} className="border-b border-stone-100">
              <td className="py-2">
                {editing?.key === s.key ? (
                  <form onSubmit={rename} className="flex gap-2">
                    <input aria-label="Nome" className={input} value={editing.name} onChange={(e) => setEditing({ key: s.key, name: e.target.value })} autoFocus required />
                    <button className={btnPrimary}>Salvar</button>
                    <button type="button" className={btn} onClick={() => setEditing(null)}>
                      Cancelar
                    </button>
                  </form>
                ) : (
                  s.name
                )}
              </td>
              <td>
                <code>{s.key}</code>
              </td>
              <td>{s.users}</td>
              <td className="space-x-2 text-right">
                <button className={btn} onClick={() => setEditing({ key: s.key, name: s.name })}>
                  Renomear
                </button>
                <button className={btn} onClick={() => confirm(`Excluir o setor ${s.name}?`) && void act(() => api.deleteSetor(s.key))}>
                  Excluir
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
