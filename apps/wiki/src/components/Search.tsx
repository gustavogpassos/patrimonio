import { useEffect, useState, type FocusEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { toRoute } from '../base-path'
import { api, type SearchHit } from '../lib/api'
import { useToast } from './Toast'

export function Search() {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const toast = useToast()

  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) {
      setHits([])
      return
    }
    let stale = false
    const t = setTimeout(() => {
      api.search(term).then((r) => !stale && setHits(r)).catch(() => !stale && setHits([]))
    }, 250)
    return () => {
      stale = true
      clearTimeout(t)
    }
  }, [q])

  const pick = async (hit: SearchHit) => {
    setOpen(false)
    setQ('')
    try {
      navigate(toRoute((await api.page(hit.pageId)).path))
    } catch (e) {
      toast.showError(e)
    }
  }
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
  }

  return (
    <div className="relative w-full max-w-xl" onBlur={onBlur}>
      <input
        type="search"
        value={q}
        placeholder="Buscar"
        aria-label="Buscar"
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        className="w-full rounded-full border-0 bg-[#e9ecf0] px-5 py-2.5 text-sm outline-none placeholder:text-[#5f6368] focus-visible:bg-white focus-visible:ring-2 focus-visible:ring-accent/40"
      />
      {open && q.trim().length >= 2 && (
        <ul className="absolute z-40 mt-1 max-h-80 w-full overflow-y-auto rounded border border-stone-200 bg-white shadow-lg">
          {hits.length === 0 && <li className="px-3 py-2 text-sm text-stone-500">Nenhum resultado.</li>}
          {hits.map((h) => (
            <li key={h.pageId}>
              <button type="button" onClick={() => pick(h)} className="block w-full px-3 py-2 text-left text-sm hover:bg-stone-100">
                <span className="block font-medium">{h.title}</span>
                <span className="block text-xs text-stone-500">{h.spaceName}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
