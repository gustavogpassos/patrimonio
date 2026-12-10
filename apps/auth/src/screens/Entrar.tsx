import { useState } from 'react'
import { api, messageFor, safeNext } from '../lib/api'
import { btnPrimary, ErrorText, Field, input } from '../lib/ui'

export default function Entrar() {
  const [login, setLogin] = useState('')
  const [senha, setSenha] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const { next } = await api.entrar(login, senha, safeNext(new URLSearchParams(location.search).get('next')))
      location.assign(next)
    } catch (err) {
      setError(messageFor(err))
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto mt-24 max-w-sm px-4">
      <h1 className="mb-6 text-2xl font-semibold">Entrar</h1>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Login">
          <input className={input} value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" autoFocus required />
        </Field>
        <Field label="Senha">
          <input className={input} type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" required />
        </Field>
        <ErrorText text={error} />
        <button className={`${btnPrimary} w-full`} disabled={busy}>
          Entrar
        </button>
      </form>
    </main>
  )
}
