import { ShortcutHint } from '@/components/ShortcutHint'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from '@/components/ui/dialog'
import { api } from '@/lib/api'
import { useShortcut } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'
import {
  DatabaseBackup,
  FolderTree,
  LayoutDashboard,
  MonitorSmartphone,
  Plus,
  Tags,
  Upload,
  Wrench,
  X,
} from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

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

const COLLAPSE_KEY = 'patrimonio.nav-collapsed'

const links = [
  { to: '/', label: 'Painel', icon: LayoutDashboard, end: true, shortcut: 'p' },
  { to: '/equipment', label: 'Equipamentos', icon: MonitorSmartphone, shortcut: 'e' },
  { to: '/maintenance', label: 'Manutenções', icon: Wrench, shortcut: 'm' },
  { to: '/sectors', label: 'Setores', icon: FolderTree, shortcut: 's' },
  { to: '/categories', label: 'Categorias', icon: Tags, shortcut: 'c' },
]

// one row of the sidebar: a pill flush with the left edge, as in the shared design
const ROW =
  'flex min-h-11 w-full items-center gap-4 rounded-r-full pl-6 pr-4 text-sm transition-colors'
const HOVER = 'hover:bg-[rgb(60_64_67/0.08)]'

function MenuLabel({ label, shortcut }: { label: string; shortcut: string }) {
  const index = label.toLocaleLowerCase('pt-BR').indexOf(shortcut)
  if (index < 0) return label
  return (
    <>
      {label.slice(0, index)}
      <span className="underline decoration-1 underline-offset-4">{label[index]}</span>
      {label.slice(index + 1)}
    </>
  )
}

function SidebarBody({
  navId,
  collapsed = false,
  onNavigate,
  onBackup,
  onRestore,
  header,
}: {
  navId: string
  collapsed?: boolean
  onNavigate?: () => void
  onBackup: () => void
  onRestore: () => void
  header?: ReactNode
}) {
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      {header}
      <div className={cn('pt-2 pb-3 pl-2', collapsed && 'flex justify-center pr-3 pl-0')}>
        <Link
          to="/equipment/new"
          title={collapsed ? 'Novo equipamento' : undefined}
          onClick={onNavigate}
          className={cn(
            'inline-flex h-14 items-center gap-3 rounded-2xl bg-tint text-[15px] font-semibold text-primary shadow-[0_1px_2px_rgb(29_32_38/0.10)] transition-shadow hover:shadow-[0_1px_3px_rgb(29_32_38/0.18),0_4px_8px_rgb(29_32_38/0.08)]',
            collapsed ? 'w-14 justify-center' : 'pr-[22px] pl-[18px]',
          )}
        >
          <Plus className="size-5 shrink-0" />
          <span className={cn(collapsed && 'sr-only')}>Novo equipamento</span>
        </Link>
      </div>
      <nav
        id={navId}
        aria-label="Principal"
        className="flex flex-1 flex-col gap-0.5 overflow-y-auto pr-3"
      >
        {links.map(({ to, label, icon: Icon, end, shortcut }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            title={collapsed ? `${label} (Alt+${shortcut.toUpperCase()})` : undefined}
            aria-keyshortcuts={`Alt+${shortcut.toUpperCase()}`}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                ROW,
                collapsed && 'justify-center px-0',
                isActive ? 'bg-tint font-semibold text-primary' : cn('text-[#3c4043]', HOVER),
              )
            }
          >
            <Icon className="size-[18px] shrink-0 text-primary" />
            <span className={cn('min-w-0 flex-1 truncate', collapsed && 'sr-only')}>
              <MenuLabel label={label} shortcut={shortcut} />
            </span>
            <span className={cn('shrink-0 text-[#6b7079]', collapsed && 'hidden')}>
              <ShortcutHint keys={`Alt ${shortcut.toUpperCase()}`} />
            </span>
          </NavLink>
        ))}
      </nav>
      <div className="pr-3 pb-3">
        <div className={cn('my-2 h-px bg-[#e3e5e8]', collapsed ? 'ml-3' : 'ml-4')} />
        <button
          type="button"
          title={collapsed ? 'Backup' : undefined}
          className={cn(ROW, HOVER, 'text-[#3c4043]', collapsed && 'justify-center px-0')}
          onClick={onBackup}
        >
          <DatabaseBackup className="size-[18px] shrink-0 text-[#5f6368]" />
          <span className={cn(collapsed && 'sr-only')}>Backup</span>
        </button>
        <button
          type="button"
          title={collapsed ? 'Restaurar' : undefined}
          className={cn(ROW, HOVER, 'text-[#3c4043]', collapsed && 'justify-center px-0')}
          onClick={onRestore}
        >
          <Upload className="size-[18px] shrink-0 text-[#5f6368]" />
          <span className={cn(collapsed && 'sr-only')}>Restaurar</span>
        </button>
        <p className={cn('pt-2 pl-6 text-xs text-[#6b7079]', collapsed && 'sr-only')}>
          versão 0.1.0
        </p>
      </div>
    </div>
  )
}

export function AppShell() {
  const fileRef = useRef<HTMLInputElement>(null)
  const location = useLocation()
  const navigate = useNavigate()
  useShortcut('p', () => navigate('/'), { alt: true, allowInField: true })
  useShortcut('e', () => navigate('/equipment'), { alt: true, allowInField: true })
  useShortcut('m', () => navigate('/maintenance'), { alt: true, allowInField: true })
  useShortcut('s', () => navigate('/sectors'), { alt: true, allowInField: true })
  useShortcut('c', () => navigate('/categories'), { alt: true, allowInField: true })
  const [mobileOpen, setMobileOpen] = useState(false)
  const [navPath, setNavPath] = useState(location.pathname)
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1'
    } catch {
      return false
    }
  })

  if (navPath !== location.pathname) {
    setNavPath(location.pathname)
    setMobileOpen(false)
  }

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)')
    const closeOnDesktop = () => {
      if (desktop.matches) setMobileOpen(false)
    }
    desktop.addEventListener('change', closeOnDesktop)
    return () => desktop.removeEventListener('change', closeOnDesktop)
  }, [])

  useEffect(() => {
    // the bar's toggle: collapse the sidebar on desktop, open the drawer on small screens
    const onMenu = () => {
      if (window.matchMedia('(min-width: 1024px)').matches) toggleCollapsed()
      else setMobileOpen((open) => !open)
    }
    window.addEventListener('intranet-barra:menu', onMenu)
    return () => window.removeEventListener('intranet-barra:menu', onMenu)
  }, [])

  function toggleCollapsed() {
    setCollapsed((current) => {
      const next = !current
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0')
      } catch {
        // preferência local é opcional
      }
      return next
    })
  }

  async function handleBackup() {
    try {
      await api.downloadBackup()
      toast.success('Backup salvo')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro no backup')
    }
  }

  async function handleRestore(file: File | undefined) {
    if (!file) return
    if (!window.confirm('O banco atual será substituído.')) return
    try {
      await api.restoreBackup(file)
      toast.success('Backup restaurado')
      window.location.reload()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro na restauração')
    }
  }

  function openRestore() {
    fileRef.current?.click()
  }

  return (
    <div className="flex h-svh flex-col overflow-hidden bg-[#f6f7f9]">
      <intranet-barra app="patrimonio" menu />
      <div className="flex min-h-0 flex-1">
      <aside
        className={cn(
          'hidden h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-out lg:flex',
          collapsed ? 'w-[4.5rem]' : 'w-64',
        )}
      >
        <SidebarBody
          navId="app-navigation"
          collapsed={collapsed}
          onBackup={() => void handleBackup()}
          onRestore={openRestore}
        />
      </aside>

      <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
        <DialogPortal>
          {/* drawer and overlay sit above the shared bar (z-index 1000), as in the design */}
          <DialogOverlay className="z-[1001] bg-black/40 lg:hidden" />
          <DialogPrimitive.Content
            className="fixed inset-y-0 left-0 z-[1001] flex h-dvh w-[min(18.5rem,88vw)] flex-col bg-white shadow-xl outline-none duration-200 data-open:animate-in data-open:slide-in-from-left data-closed:animate-out data-closed:slide-out-to-left lg:hidden"
          >
            <SidebarBody
              navId="app-navigation-mobile"
              onNavigate={() => setMobileOpen(false)}
              onBackup={() => void handleBackup()}
              onRestore={openRestore}
              header={
                <div className="flex items-start justify-between gap-3 px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-2">
                  <div className="min-w-0">
                    <DialogTitle className="truncate text-lg font-semibold tracking-tight">
                      Patrimônio
                    </DialogTitle>
                    <DialogDescription>Informática</DialogDescription>
                  </div>
                  <DialogClose asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-11 shrink-0"
                      aria-label="Fechar menu"
                    >
                      <X />
                    </Button>
                  </DialogClose>
                </div>
              }
            />
          </DialogPrimitive.Content>
        </DialogPortal>
      </Dialog>

      <main className="min-h-0 min-w-0 flex-1 overflow-auto bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6 lg:mr-4 lg:mb-4 lg:rounded-2xl lg:px-8 lg:py-7">
        <Outlet />
      </main>

      <input
        ref={fileRef}
        type="file"
        accept=".db"
        className="hidden"
        onChange={(e) => {
          void handleRestore(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      </div>
    </div>
  )
}
