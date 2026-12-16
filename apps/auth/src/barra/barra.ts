import type { AppLink } from '../server/groups'
import { initials, menuApps } from './menu'

type Eu = { id: string; login: string; name: string; admin: boolean; apps: AppLink[] }

const SVG = 'http://www.w3.org/2000/svg'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

// Simple self-made 16x16 icons, drawn from path data.
const PATHS: Record<string, string> = {
  menu: 'M2 4h12M2 8h12M2 12h12',
  grid: 'M3.5 3.5h0M8 3.5h0M12.5 3.5h0M3.5 8h0M8 8h0M12.5 8h0M3.5 12.5h0M8 12.5h0M12.5 12.5h0',
  home: 'M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z',
  patrimonio: 'M2 5l6-3 6 3v7H2zM6 12V8h4v4',
  chamados: 'M2 3h12v8H7l-3 3v-3H2z',
  wiki: 'M3 2h8l2 2v10H3zM5 6h6M5 9h6M5 12h4',
  admin: 'M8 2l5 2v4c0 3-2 5-5 6-3-1-5-3-5-6V4z',
}

function icon(name: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(SVG, 'path')
  path.setAttribute('d', PATHS[name] ?? PATHS.grid!)
  svg.append(path)
  return svg
}

function button(label: string, cls: string): HTMLButtonElement {
  const b = el('button', cls)
  b.type = 'button'
  b.setAttribute('aria-label', label)
  b.setAttribute('aria-expanded', 'false')
  return b
}

class IntranetBarra extends HTMLElement {
  private dropdowns: { btn: HTMLButtonElement; panel: HTMLElement }[] = []

  connectedCallback() {
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' })
    root.replaceChildren()
    this.dropdowns = []
    const link = el('link')
    link.rel = 'stylesheet'
    link.href = '/auth/barra.css'
    const bar = el('header', 'bar')
    root.append(link, bar)
    document.addEventListener('click', this.onDocClick)
    document.addEventListener('keydown', this.onKey)
    void this.load(bar)
  }

  disconnectedCallback() {
    document.removeEventListener('click', this.onDocClick)
    document.removeEventListener('keydown', this.onKey)
  }

  private onDocClick = (e: MouseEvent) => {
    if (!e.composedPath().includes(this)) this.closeAll()
  }
  private onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') this.closeAll()
  }

  private closeAll(except?: HTMLElement) {
    for (const d of this.dropdowns) {
      const open = d.panel === except
      d.panel.hidden = !open
      d.btn.setAttribute('aria-expanded', String(open))
    }
  }

  private dropdown(btn: HTMLButtonElement, panel: HTMLElement): HTMLElement {
    panel.hidden = true
    btn.addEventListener('click', () => this.closeAll(panel.hidden ? panel : undefined))
    this.dropdowns.push({ btn, panel })
    const wrap = el('div', 'drop')
    wrap.append(btn, panel)
    return wrap
  }

  private async load(bar: HTMLElement) {
    let eu: Eu
    try {
      const res = await fetch('/auth/api/eu', { credentials: 'same-origin' })
      if (res.status === 401) {
        location.assign('/auth/entrar?next=' + encodeURIComponent(location.pathname + location.search))
        return
      }
      if (!res.ok) return
      eu = (await res.json()) as Eu
    } catch {
      return
    }

    const current = this.getAttribute('app')
    const apps = menuApps(eu.apps, current)
    const left = el('div', 'side')

    if (this.hasAttribute('menu')) {
      const toggle = button('Menu', 'icon-btn')
      toggle.removeAttribute('aria-expanded')
      toggle.append(icon('menu'))
      toggle.addEventListener('click', () => window.dispatchEvent(new CustomEvent('intranet-barra:menu')))
      left.append(toggle)
    }

    const appsBtn = button('Aplicativos', 'icon-btn apps-btn')
    appsBtn.append(icon('grid'))
    const appsPanel = el('nav', 'panel apps')
    appsPanel.setAttribute('aria-label', 'Aplicativos')
    const head = el('div', 'apps-head')
    head.append(icon('home'), el('span', undefined, 'Intranet'))
    const grid = el('div', 'grid')
    for (const a of apps) {
      const item = el('a', `app app-${a.key}${a.current ? ' current' : ''}`)
      item.href = a.url
      const tile = el('span', 'tile')
      tile.append(icon(a.key))
      item.append(tile, el('span', undefined, a.name))
      if (a.current) item.setAttribute('aria-current', 'page')
      grid.append(item)
    }
    appsPanel.append(head, grid)
    // the apps switcher comes before the title, as in Atlassian products
    left.append(this.dropdown(appsBtn, appsPanel))

    // The current app's icon takes its accent color (barra.css); outside an app, the intranet's.
    const here = apps.find((a) => a.current)
    const title = el('div', 'title')
    title.append(icon(here?.key ?? 'home'), el('span', undefined, here?.name ?? 'Intranet'))
    left.append(title)

    const userBtn = button('Conta', 'avatar-btn')
    userBtn.append(el('span', 'avatar', initials(eu.name)))
    const userPanel = el('div', 'panel')
    const who = el('div', 'who', eu.name)
    who.append(el('small', undefined, eu.login))
    userPanel.append(who)
    const pwd = el('a', 'item')
    pwd.href = '/auth/trocar-senha?next=' + encodeURIComponent(location.pathname + location.search)
    pwd.textContent = 'Trocar senha'
    const form = el('form')
    form.method = 'post'
    form.action = '/auth/api/sair'
    const out = el('button', 'item', 'Sair')
    out.type = 'submit'
    form.append(out)
    userPanel.append(pwd, form)

    const right = el('div', 'side')
    right.append(this.dropdown(userBtn, userPanel))
    bar.replaceChildren(left, right)
  }
}

if (!customElements.get('intranet-barra')) customElements.define('intranet-barra', IntranetBarra)
