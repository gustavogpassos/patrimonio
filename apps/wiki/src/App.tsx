import { useCallback, useEffect, useState } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { BASE_PATH } from './base-path'
import { ToastProvider } from './components/Toast'
import { WikiShell } from './components/WikiShell'
import { api, type Space } from './lib/api'
import { LOAD_FAILED_TEXT } from './lib/loadFailure'
import { ShellProvider } from './lib/shell'
import { Resolved } from './screens/Resolved'
import { SpacesAdmin } from './screens/SpacesAdmin'

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'intranet-barra': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        app: string
        menu?: boolean
      }
    }
  }
}

function Layout({ spaces, root, reloadSpaces }: { spaces: Space[]; root: boolean; reloadSpaces: () => Promise<void> }) {
  return (
    <ShellProvider spaces={spaces} root={root}>
      <WikiShell>
        <Routes>
          <Route path="/espacos" element={<SpacesAdmin reloadSpaces={reloadSpaces} />} />
          <Route path="*" element={<Resolved />} />
        </Routes>
      </WikiShell>
    </ShellProvider>
  )
}

export default function App() {
  const [spaces, setSpaces] = useState<Space[] | null>(null)
  const [root, setRoot] = useState(false)
  const [failed, setFailed] = useState(false)
  const reloadSpaces = useCallback(() => api.spaces().then(setSpaces), [])

  useEffect(() => {
    // A 401 here sends the browser to the login (see lib/api.ts).
    api.session().then((s) => { setRoot(s.root); return reloadSpaces() }).catch(() => setFailed(true))
  }, [reloadSpaces])

  return (
    <ToastProvider>
      <BrowserRouter basename={BASE_PATH}>{spaces && <Layout spaces={spaces} root={root} reloadSpaces={reloadSpaces} />}</BrowserRouter>
      {failed && !spaces && <p className="p-4">{LOAD_FAILED_TEXT}</p>}
    </ToastProvider>
  )
}
