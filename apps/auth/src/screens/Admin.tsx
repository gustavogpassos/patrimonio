import { useEffect, useState } from 'react'
import { api, ApiError, goToLogin } from '../lib/api'
import { PathIcon, Shell } from '../shell/Shell'
import Setores from './Setores'
import Usuarios from './Usuarios'

// Admin screens are separate page loads (no client router).
const go = (href: string) => () => location.assign(href)

// Shell for /auth/admin*: the shared app shell and the admin-only check.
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
  if (!allowed) {
    return (
      <div className="flex min-h-svh flex-col bg-[#f6f7f9]">
        <intranet-barra app="admin" />
        <main className="mx-auto max-w-4xl px-4 py-8">
          <p>
            Acesso restrito.{' '}
            <a href="/" className="underline">
              Voltar ao início
            </a>
          </p>
        </main>
      </div>
    )
  }
  return (
    <Shell
      app="admin"
      name="Administração"
      primary={{ label: 'Novo usuário', href: '/auth/admin?novo=1', go: go('/auth/admin?novo=1'), shortcut: 'n' }}
      items={[
        {
          label: 'Usuários',
          href: '/auth/admin',
          go: go('/auth/admin'),
          icon: <PathIcon d="M6 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM1.5 13.5c.5-2.3 2.3-3.5 4.5-3.5s4 1.2 4.5 3.5M11 2.2a2.5 2.5 0 0 1 0 4.6M12.5 10.2c1.1.5 1.8 1.6 2 3.3" />,
          active: !setores,
          shortcut: 'u',
        },
        {
          label: 'Setores',
          href: '/auth/admin/setores',
          go: go('/auth/admin/setores'),
          icon: <PathIcon d="M2 4h4l1 1.5h7V13H2z" />,
          active: setores,
          shortcut: 's',
        },
      ]}
    >
      <div className="mx-auto max-w-4xl">{setores ? <Setores /> : <Usuarios />}</div>
    </Shell>
  )
}
