import { useEffect, useState } from 'react'
import { api, ApiError, goToLogin, type Me } from '../lib/api'

export default function Inicio() {
  const [me, setMe] = useState<Me | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    api
      .me()
      .then(setMe)
      .catch((e) => (e instanceof ApiError && e.status === 401 ? goToLogin() : setFailed(true)))
  }, [])

  return (
    <>
      <intranet-barra />
      <main className="mx-auto max-w-3xl px-4 py-10">
        {failed && <p role="alert">Não foi possível carregar seus aplicativos.</p>}
        {me && (
          <>
            <h1 className="mb-6 text-2xl font-semibold">Olá, {me.name}</h1>
            {me.apps.length === 0 ? (
              <p className="text-stone-600">Você ainda não tem acesso a nenhum aplicativo.</p>
            ) : (
              <ul className="grid gap-4 sm:grid-cols-2">
                {me.apps.map((a) => (
                  <li key={a.key}>
                    <a href={a.url} className="block rounded border border-stone-200 p-5 text-lg font-medium hover:bg-stone-50">
                      {a.name}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </main>
    </>
  )
}
