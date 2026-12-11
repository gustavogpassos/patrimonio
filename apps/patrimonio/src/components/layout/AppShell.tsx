import { BASE_PATH } from '@/base-path'
import { api } from '@/lib/api'
import { Shell, type ShellItem } from '@/shell/Shell'
import {
  DatabaseBackup,
  FolderTree,
  LayoutDashboard,
  MonitorSmartphone,
  Tags,
  Upload,
  Wrench,
} from 'lucide-react'
import { useRef } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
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

const links = [
  { to: '/', label: 'Painel', icon: LayoutDashboard, end: true, shortcut: 'p' },
  { to: '/equipment', label: 'Equipamentos', icon: MonitorSmartphone, end: false, shortcut: 'e' },
  { to: '/maintenance', label: 'Manutenções', icon: Wrench, end: false, shortcut: 'm' },
  { to: '/sectors', label: 'Setores', icon: FolderTree, end: false, shortcut: 's' },
  { to: '/categories', label: 'Categorias', icon: Tags, end: false, shortcut: 'c' },
]

export function AppShell() {
  const fileRef = useRef<HTMLInputElement>(null)
  const { pathname } = useLocation()
  const navigate = useNavigate()

  const items: ShellItem[] = links.map(({ to, label, icon: Icon, end, shortcut }) => ({
    label,
    shortcut,
    href: to === '/' ? `${BASE_PATH}/` : `${BASE_PATH}${to}`,
    go: () => navigate(to),
    icon: <Icon className="size-[18px]" />,
    active: end ? pathname === to : pathname === to || pathname.startsWith(`${to}/`),
  }))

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

  // ponytail: the primary action has no shell shortcut; each page owns Alt+N for its own "new".
  return (
    <Shell
      app="patrimonio"
      name="Patrimônio"
      primary={{
        label: 'Novo equipamento',
        href: `${BASE_PATH}/equipment/new`,
        go: () => navigate('/equipment/new'),
      }}
      items={items}
      actions={[
        { label: 'Backup', icon: <DatabaseBackup className="size-[18px]" />, run: () => void handleBackup() },
        { label: 'Restaurar', icon: <Upload className="size-[18px]" />, run: () => fileRef.current?.click() },
      ]}
      note="versão 0.1.0"
    >
      <Outlet />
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
    </Shell>
  )
}
