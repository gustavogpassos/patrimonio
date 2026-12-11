import { useEffect, useState } from 'react'
import { api, ApiError, goToLogin } from '../lib/api'
import Setores from './Setores'
import Usuarios from './Usuarios'

// sidebar rows: round pills on small screens, pills flush with the left edge on desktop (shared design)
const navClass = (active: boolean) =>
  `flex min-h-11 shrink-0 items-center gap-4 rounded-full px-4 text-sm whitespace-nowrap transition-colors md:rounded-l-none md:pl-6 ${
    active ? 'bg-tint font-semibold text-accent' : 'text-[#3c4043] hover:bg-[rgb(60_64_67/0.08)]'
  }`

function NavIcon({ d }: { d: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0 text-accent"
    >
      <path d={d} />
    </svg>
  )
}

// Shell for /auth/admin*: top bar, sidebar and the admin-only check.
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
  return (
    <div className="flex min-h-svh flex-col bg-[#f6f7f9]">
      <intranet-barra app="admin" />
      {allowed ? (
        <div className="flex flex-1 flex-col md:flex-row">
          <aside className="shrink-0 md:w-64">
            <nav
              aria-label="Administração"
              className="flex gap-1 overflow-x-auto px-3 py-2 md:flex-col md:gap-0.5 md:overflow-visible md:pr-3 md:pl-0"
            >
              <a href="/auth/admin" aria-current={setores ? undefined : 'page'} className={navClass(!setores)}>
                <NavIcon d="M6 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM1.5 13.5c.5-2.3 2.3-3.5 4.5-3.5s4 1.2 4.5 3.5M11 2.2a2.5 2.5 0 0 1 0 4.6M12.5 10.2c1.1.5 1.8 1.6 2 3.3" />
                Usuários
              </a>
              <a href="/auth/admin/setores" aria-current={setores ? 'page' : undefined} className={navClass(setores)}>
                <NavIcon d="M2 4h4l1 1.5h7V13H2z" />
                Setores
              </a>
            </nav>
          </aside>
          <main className="min-w-0 flex-1 bg-white px-4 py-6 sm:px-6 md:mr-4 md:mb-4 md:rounded-2xl md:px-8 md:py-7">
            <div className="mx-auto max-w-4xl">{setores ? <Setores /> : <Usuarios />}</div>
          </main>
        </div>
      ) : (
        <main className="mx-auto max-w-4xl px-4 py-8">
          <p>
            Acesso restrito.{' '}
            <a href="/" className="underline">
              Voltar ao início
            </a>
          </p>
        </main>
      )}
    </div>
  )
}
