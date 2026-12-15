import { api } from '@/lib/api'
import { useEffect, useState } from 'react'

type Connection = { state: string; qr: string | null }

export function WhatsappPage() {
  const [conn, setConn] = useState<Connection | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Sequential polling: the next request starts only after the current one settles.
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    api
      .whatsappConnection()
      .then((c) => {
        if (!alive) return
        setConn(c)
        setError(null)
        timer = setTimeout(() => setTick((t) => t + 1), 3000)
      })
      .catch((e: Error) => {
        if (!alive) return
        setError(e.message)
        // 403 is final; anything else may recover.
        if (e.message !== 'Sem permissão.') timer = setTimeout(() => setTick((t) => t + 1), 3000)
      })
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [tick])

  async function disconnect() {
    if (!window.confirm('Desconectar o WhatsApp? Os avisos e o atendimento por WhatsApp ficarão parados.')) return
    try {
      await api.whatsappDisconnect()
      setTick((t) => t + 1)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <main className="mx-auto max-w-xl px-4 py-6">
      <h1 className="text-lg font-semibold tracking-tight text-zinc-950">WhatsApp</h1>
      <div className="mt-4 rounded-lg border border-zinc-200 bg-white p-6 text-sm text-zinc-800">
        {error ? (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        ) : !conn ? (
          <p>Carregando…</p>
        ) : conn.state === 'conectado' ? (
          <div className="flex items-center justify-between gap-4">
            <p className="font-medium">WhatsApp conectado</p>
            <button
              type="button"
              onClick={disconnect}
              className="h-9 rounded-lg border border-zinc-300 px-3 text-sm font-medium hover:bg-zinc-50"
            >
              Desconectar
            </button>
          </div>
        ) : conn.state === 'conectando' || !conn.qr ? (
          <p>Conectando…</p>
        ) : (
          <div>
            <p className="font-medium">Escaneie o QR code no WhatsApp do celular</p>
            <img src={conn.qr} alt="QR code do WhatsApp" className="mt-4 size-64" />
          </div>
        )}
      </div>
    </main>
  )
}
