import { useEffect, useState } from 'react'
import { api, ApiError, goToLogin } from '../lib/api'
import Setores from './Setores'
import Usuarios from './Usuarios'

// Shell for /auth/admin*: top bar, tabs and the admin-only check.
export default function Admin() {
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const setores = location.pathname.startsWith('/auth/admin/setores')

  useEffect(() => {
    api
      .me()
      .then((me) => setAllowed(me.admin))
      .catch((e) => (e instanceof ApiError && e.status === 401 ? goToLogin() : setAllowed(false)))
  }, [])

  if (allowed === null) return null
  const tab = (active: boolean) => `border-b-2 px-1 pb-2 ${active ? 'border-stone-900 font-medium' : 'border-transparent text-stone-600 hover:text-stone-900'}`
  return (
    <>
      <intranet-barra app="admin" />
      <main className="mx-auto max-w-4xl px-4 py-8">
        {allowed ? (
          <>
            <nav className="mb-6 flex gap-6 border-b border-stone-200">
              <a href="/auth/admin" className={tab(!setores)}>
                Usuários
              </a>
              <a href="/auth/admin/setores" className={tab(setores)}>
                Setores
              </a>
            </nav>
            {setores ? <Setores /> : <Usuarios />}
          </>
        ) : (
          <p>
            Acesso restrito.{' '}
            <a href="/" className="underline">
              Voltar ao início
            </a>
          </p>
        )}
      </main>
    </>
  )
}
