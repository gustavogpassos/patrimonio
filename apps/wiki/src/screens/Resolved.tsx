import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { toRoute } from '../base-path'
import { useToast } from '../components/Toast'
import { api } from '../lib/api'
import { Cover } from './Cover'
import { coverRedirect, type Outcome } from './coverRedirect'
import { PageEditor } from './PageEditor'
import { PageRead } from './PageRead'

// Any path except /espacos: ask the API what the address is, then show it.
export function Resolved() {
  const { pathname } = useLocation()
  const [query] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const [shown, setShown] = useState<{ path: string; outcome: Outcome } | null>(null)

  useEffect(() => {
    let stale = false
    api
      .resolve(pathname.replace(/^\/+|\/+$/g, ''))
      .then((result) => {
        if (stale) return
        const outcome = coverRedirect(result)
        if (outcome.action === 'redirect') {
          toast.show(outcome.toast)
          navigate(toRoute(outcome.to), { replace: true })
        } else {
          setShown({ path: pathname, outcome })
        }
      })
      .catch(toast.showError)
    return () => {
      stale = true
    }
  }, [pathname, navigate, toast.show, toast.showError])

  if (!shown || shown.path !== pathname || shown.outcome.action === 'redirect') return null
  const o = shown.outcome
  if (o.action === 'page') {
    return query.get('editar') === '1' ? <PageEditor mode="edit" pageId={o.pageId} /> : <PageRead pageId={o.pageId} />
  }
  if (query.get('nova') === '1') {
    return <PageEditor mode="new" spaceKey={o.spaceKey} folderId={query.get('pasta') ?? o.expandFolderId} />
  }
  return <Cover spaceKey={o.spaceKey} expandFolderId={o.expandFolderId} />
}
