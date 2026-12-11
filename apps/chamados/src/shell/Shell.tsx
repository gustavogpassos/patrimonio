// The intranet app shell: top bar, sidebar and main card, the same in every app.
// Copied verbatim into apps/{patrimonio,chamados,wiki,auth}/src/shell/Shell.tsx: change all four together.
// Needs the theme colors `brand` (the app's accent) and `tint` in the app's CSS.
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'

export type ShellApp = 'patrimonio' | 'chamados' | 'wiki' | 'admin'

// A place in the app. `href` is the real URL (new tab, copy link); `go` moves there (router or full load).
export type ShellLink = { label: string; href: string; go: () => void }

export type ShellItem = ShellLink & {
  icon: ReactNode
  active: boolean
  shortcut?: string // Alt+letter; the letter should appear in the label
  children?: ReactNode // shown under the item while the sidebar is open (Wiki: the space tree)
}

export type ShellAction = { label: string; icon: ReactNode; run: () => void }

type Props = {
  app: ShellApp
  name: string // drawer title on small screens
  primary?: ShellLink & { shortcut?: string } // tinted button on top of the sidebar
  heading?: string // small label above the items
  items: ShellItem[]
  actions?: ShellAction[] // secondary actions at the bottom of the sidebar
  note?: string // small text under the actions
  top?: ReactNode // row between the bar and the content (Wiki search)
  children: ReactNode // page content, inside the white card
}

const DESKTOP = '(min-width: 1024px)'
const ROW = 'flex min-h-11 w-full items-center gap-4 rounded-r-full text-left text-sm transition-colors'
const HOVER = 'hover:bg-[rgb(60_64_67/0.08)]'

// 16-unit stroke icon; the color comes from the parent.
export function PathIcon({ d, size = 18 }: { d: string; size?: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d={d} />
    </svg>
  )
}

function Kbd({ keys }: { keys: string }) {
  return (
    <kbd className="pointer-events-none ml-1 hidden rounded border border-current/25 px-1 font-mono text-[10px] leading-4 font-normal sm:inline">
      {keys}
    </kbd>
  )
}

// Underlines the shortcut letter in the label.
function Label({ label, shortcut }: { label: string; shortcut: string }) {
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

// A plain left click lets the app navigate; modified clicks keep the browser's behavior.
function follow(event: MouseEvent, link: ShellLink) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  link.go()
}

const keyHint = (shortcut: string | undefined) => (shortcut ? `Alt+${shortcut.toUpperCase()}` : undefined)

function Body({ props, collapsed, onNavigate }: { props: Props; collapsed: boolean; onNavigate?: () => void }) {
  const { primary, heading, items, actions, note } = props
  const hasFooter = (actions?.length ?? 0) > 0 || Boolean(note)
  const pad = collapsed ? 'justify-center' : 'pr-4 pl-6'
  return (
    // any link followed from the drawer closes it
    <div
      className="flex h-full min-h-0 w-full flex-col"
      onClick={(event) => {
        if (onNavigate && (event.target as Element).closest('a')) onNavigate()
      }}
    >
      {primary && (
        <div className={collapsed ? 'flex justify-center pt-2 pb-3' : 'pt-2 pb-3 pl-2'}>
          <a
            href={primary.href}
            title={collapsed ? primary.label : undefined}
            aria-keyshortcuts={keyHint(primary.shortcut)}
            onClick={(event) => follow(event, primary)}
            className={`inline-flex h-14 items-center gap-3 rounded-2xl bg-tint text-[15px] font-semibold text-brand shadow-[0_1px_2px_rgb(29_32_38/0.10)] transition-shadow hover:shadow-[0_1px_3px_rgb(29_32_38/0.18),0_4px_8px_rgb(29_32_38/0.08)] ${collapsed ? 'w-14 justify-center' : 'pr-[22px] pl-[18px]'}`}
          >
            <PathIcon d="M8 3v10M3 8h10" size={20} />
            <span className={collapsed ? 'sr-only' : ''}>{primary.label}</span>
          </a>
        </div>
      )}
      <nav aria-label={heading ?? 'Principal'} className={`flex flex-1 flex-col gap-0.5 overflow-y-auto pr-3 ${primary ? '' : 'pt-2'}`}>
        {heading && (
          <p className={collapsed ? 'sr-only' : 'pt-1 pb-2 pl-6 text-xs font-semibold tracking-[0.06em] text-[#5f6368] uppercase'}>{heading}</p>
        )}
        {items.map((item) => (
          <div key={item.href}>
            <a
              href={item.href}
              aria-current={item.active ? 'page' : undefined}
              title={collapsed ? (item.shortcut ? `${item.label} (${keyHint(item.shortcut)})` : item.label) : undefined}
              aria-keyshortcuts={keyHint(item.shortcut)}
              onClick={(event) => follow(event, item)}
              className={`${ROW} ${pad} ${item.active ? 'bg-tint font-semibold text-brand' : `text-[#3c4043] ${HOVER}`}`}
            >
              <span className="flex shrink-0 text-brand">{item.icon}</span>
              <span className={collapsed ? 'sr-only' : 'min-w-0 flex-1 truncate'}>
                {item.shortcut ? <Label label={item.label} shortcut={item.shortcut} /> : item.label}
              </span>
              {item.shortcut && !collapsed && (
                <span className="shrink-0 text-[#6b7079]">
                  <Kbd keys={`Alt ${item.shortcut.toUpperCase()}`} />
                </span>
              )}
            </a>
            {!collapsed && item.children}
          </div>
        ))}
      </nav>
      {hasFooter && (
        <div className="pr-3 pb-3">
          <div className={`my-2 h-px bg-[#e3e5e8] ${collapsed ? 'ml-3' : 'ml-4'}`} />
          {actions?.map((action) => (
            <button
              key={action.label}
              type="button"
              title={collapsed ? action.label : undefined}
              onClick={() => {
                onNavigate?.()
                action.run()
              }}
              className={`${ROW} ${pad} ${HOVER} text-[#3c4043]`}
            >
              <span className="flex shrink-0 text-[#5f6368]">{action.icon}</span>
              <span className={collapsed ? 'sr-only' : ''}>{action.label}</span>
            </button>
          ))}
          {note && <p className={collapsed ? 'sr-only' : 'pt-2 pl-6 text-xs text-[#6b7079]'}>{note}</p>}
        </div>
      )}
    </div>
  )
}

export function Shell(props: Props) {
  const { app, name, items, primary, top, children } = props
  const storageKey = `${app}.nav-collapsed`
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === '1'
    } catch {
      return false
    }
  })
  const [drawer, setDrawer] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const latest = useRef({ items, primary })
  useEffect(() => {
    latest.current = { items, primary }
  })

  // The bar's menu button: collapse the sidebar on desktop, open the drawer on small screens.
  useEffect(() => {
    const onMenu = () => {
      if (!window.matchMedia(DESKTOP).matches) {
        setDrawer((open) => !open)
        return
      }
      setCollapsed((current) => {
        const next = !current
        try {
          localStorage.setItem(storageKey, next ? '1' : '0')
        } catch {
          // the preference is optional
        }
        return next
      })
    }
    window.addEventListener('intranet-barra:menu', onMenu)
    return () => window.removeEventListener('intranet-barra:menu', onMenu)
  }, [storageKey])

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (drawer && !d.open) d.showModal()
    if (!drawer && d.open) d.close()
  }, [drawer])

  useEffect(() => {
    const desktop = window.matchMedia(DESKTOP)
    const onChange = () => {
      if (desktop.matches) setDrawer(false)
    }
    desktop.addEventListener('change', onChange)
    return () => desktop.removeEventListener('change', onChange)
  }, [])

  // Alt+letter: go to the item, or run the primary action. Works inside fields too.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return
      if (!event.code.startsWith('Key')) return
      const key = event.code.slice(3).toLowerCase()
      const { items: list, primary: main } = latest.current
      const target = main?.shortcut === key ? main : list.find((item) => item.shortcut === key)
      if (!target) return
      event.preventDefault()
      setDrawer(false)
      target.go()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="flex h-svh flex-col overflow-hidden bg-[#f6f7f9]">
      <intranet-barra app={app} menu />
      {top}
      <div className="flex min-h-0 flex-1">
        <aside
          className={`hidden h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-out lg:flex ${collapsed ? 'w-[4.5rem]' : 'w-64'}`}
        >
          <Body props={props} collapsed={collapsed} />
        </aside>
        <main className="min-h-0 min-w-0 flex-1 overflow-auto bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6 lg:mr-4 lg:mb-4 lg:rounded-2xl lg:px-8 lg:py-7">
          {children}
        </main>
      </div>
      {/* small screens: the sidebar as a drawer; the native modal dialog sits above the bar */}
      <dialog
        ref={dialog}
        aria-label={name}
        onClose={() => setDrawer(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) setDrawer(false)
        }}
        className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(18.5rem,88vw)] max-w-none bg-white p-0 shadow-xl backdrop:bg-black/40"
      >
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between gap-3 px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-2">
            <h2 className="truncate text-lg font-semibold tracking-tight text-[#1d2026]">{name}</h2>
            <button
              type="button"
              aria-label="Fechar menu"
              onClick={() => setDrawer(false)}
              className="flex size-11 shrink-0 items-center justify-center rounded-full text-[#5f6368] hover:bg-[rgb(60_64_67/0.08)]"
            >
              <PathIcon d="M4 4l8 8M12 4l-8 8" size={20} />
            </button>
          </div>
          <Body props={props} collapsed={false} onNavigate={() => setDrawer(false)} />
        </div>
      </dialog>
    </div>
  )
}
