import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { ApiError } from '../lib/api'

// Spec section 7 table, plus the one phrase without an API code (section 5).
const PHRASES: Record<string, string> = {
  'titulo-vazio': 'O título é obrigatório.',
  'nome-repetido': 'Já existe um item com este nome aqui.',
  'tipo-invalido': 'Escolha um tipo.',
  'chave-invalida': 'Chave inválida.',
  'chave-repetida': 'Esta chave já existe.',
  'arquivo-grande': 'O arquivo passa de 10 MB.',
  'arquivo-invalido': 'Este arquivo não é aceito.',
  'limite-arquivos': 'Esta página chegou ao limite de arquivos.',
  'pasta-com-conteudo': 'Esvazie a pasta antes de apagar.',
  'pasta-nao-move': 'Pasta não pode ser movida.',
  'corpo-grande': 'O texto é longo demais.',
  'nao-autenticado': 'Sua sessão expirou. Abra a wiki em outra aba para entrar e depois salve de novo.',
}
export const GENERIC_ERROR_TEXT = 'Não foi possível concluir. Tente novamente.'
export const SAVE_FIRST_TEXT = 'Salve a página antes de adicionar arquivos.'

type ToastApi = {
  show: (text: string) => void
  // Shows the phrase for an API error code, or a generic one when there is none.
  showError: (err: unknown) => void
}
const Ctx = createContext<ToastApi>({ show: () => {}, showError: () => {} })
export const useToast = () => useContext(Ctx)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null)
  const show = useCallback((text: string) => setToast((t) => ({ text, n: (t?.n ?? 0) + 1 })), [])
  const showError = useCallback(
    (err: unknown) => {
      const phrase = err instanceof ApiError && err.code ? PHRASES[err.code] : undefined
      show(phrase ?? GENERIC_ERROR_TEXT)
    },
    [show],
  )

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 10_000)
    return () => clearTimeout(t)
  }, [toast])

  return (
    <Ctx value={{ show, showError }}>
      {children}
      {toast && (
        <div role="status" className="fixed right-4 bottom-4 z-50 flex max-w-sm items-start gap-3 rounded bg-stone-900 px-4 py-3 text-sm text-white shadow-lg">
          <p>{toast.text}</p>
          <button type="button" aria-label="Fechar aviso" className="text-stone-300 hover:text-white" onClick={() => setToast(null)}>
            Fechar
          </button>
        </div>
      )}
    </Ctx>
  )
}
