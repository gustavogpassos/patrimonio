import { useCallback, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { toRoute } from '../base-path'
import { useToast } from '../components/Toast'
import { MISSING_TEXT } from '../screens/coverRedirect'
import { ApiError } from './api'

export const LOAD_FAILED_TEXT = 'Não foi possível carregar.'

// A missing page goes to /home with the missing notice (unless already there, to avoid a loop);
// any other load failure becomes a visible text state instead of a blank screen.
export function useLoadFailure() {
  const toast = useToast()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [failed, setFailed] = useState(false)
  const fail = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 404 && pathname !== '/home') {
        toast.show(MISSING_TEXT)
        navigate(toRoute('/wiki/home'), { replace: true })
      } else setFailed(true)
    },
    [toast.show, navigate, pathname],
  )
  return { failed, fail, reset: useCallback(() => setFailed(false), []) }
}
