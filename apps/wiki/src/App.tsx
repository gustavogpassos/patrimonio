import { useCallback, useEffect, useState } from 'react'
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom'
import { BASE_PATH } from './base-path'
import { Search } from './components/Search'
import { Sidebar } from './components/Sidebar'
import { ToastProvider } from './components/Toast'
import { api, type Space } from './lib/api'
import { LOAD_FAILED_TEXT } from './lib/loadFailure'
import { ShellProvider } from './lib/shell'
import { Resolved } from './screens/Resolved'
import { SpacesAdmin } from './screens/SpacesAdmin'

const wide = () => window.matchMedia('(min-width: 768px)').matches

function Layout({ spaces, root, reloadSpaces }: { spaces: Space[]; root: boolean; reloadSpaces: () => Promise<void> }) {
  const [menu, setMenu] = useState(wide)
  const { pathname } = useLocation()
  useEffect(() => {
    if (!wide()) setMenu(false) // close the drawer after navigating on a narrow screen
  }, [pathname])

  return (
    <ShellProvider spaces={spaces} root={root}>
      <div className="flex h-screen flex-col">
        <header className="flex items-center gap-3 border-b border-stone-200 px-4 py-2">
          <button type="button" className="rounded border border-stone-300 px-2 py-1 text-sm md:hidden" onClick={() => setMenu((m) => !m)}>
            Menu
          </button>
          <Link to="/home" className="font-semibold">Wiki</Link>
          <div className="flex flex-1 justify-center">
            <Search />
          </div>
          <form method="post" action={`${BASE_PATH}/api/auth/logout`}>
            <button type="submit" className="rounded border border-stone-300 px-3 py-1 text-sm hover:bg-stone-100">Sair</button>
          </form>
        </header>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <Sidebar open={menu} />
          <main className="min-w-0 flex-1 overflow-y-auto p-4 md:p-8">
            <Routes>
              <Route path="/espacos" element={<SpacesAdmin reloadSpaces={reloadSpaces} />} />
              <Route path="*" element={<Resolved />} />
            </Routes>
          </main>
        </div>
      </div>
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
