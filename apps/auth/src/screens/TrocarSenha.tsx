import { useState } from 'react'
import { api, ApiError, goToLogin, messageFor, safeNext } from '../lib/api'
import { btnPrimary, ErrorText, Field, input } from '../lib/ui'

export default function TrocarSenha() {
  const [atual, setAtual] = useState('')
  const [nova, setNova] = useState('')
  const [repetir, setRepetir] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (nova !== repetir) return setError('As senhas novas não coincidem.')
    setBusy(true)
    setError(null)
    try {
      await api.trocarSenha(atual, nova)
      location.assign(safeNext(new URLSearchParams(location.search).get('next')))
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return goToLogin()
      setError(messageFor(err))
      setBusy(false)
    }
  }

  return (
    <>
      <main className="mx-auto mt-16 max-w-sm px-4">
        <h1 className="mb-6 text-2xl font-semibold">Trocar senha</h1>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Senha atual">
            <input className={input} type="password" value={atual} onChange={(e) => setAtual(e.target.value)} autoComplete="current-password" autoFocus required />
          </Field>
          <Field label="Nova senha">
            <input className={input} type="password" value={nova} onChange={(e) => setNova(e.target.value)} autoComplete="new-password" required />
          </Field>
          <Field label="Repetir nova senha">
            <input className={input} type="password" value={repetir} onChange={(e) => setRepetir(e.target.value)} autoComplete="new-password" required />
          </Field>
          <ErrorText text={error} />
          <button className={`${btnPrimary} w-full`} disabled={busy}>
            Trocar senha
          </button>
        </form>
        {/* Gate page: no top bar (its /eu call is 401 for a must-change session); a way out only. */}
        <form method="post" action="/auth/api/sair" className="mt-4 text-center">
          <button className="text-sm text-stone-600 underline">Sair</button>
        </form>
      </main>
    </>
  )
}
