// The single place where permission rules live. Table: docs/superpowers/specs/2026-12-08-auth-design.md, 7.3.

export type Papel = 'leitor' | 'editor'

export type AppLink = { key: 'patrimonio' | 'chamados' | 'wiki' | 'admin'; name: string; url: string }

const APPS: (AppLink & { group: string })[] = [
  { key: 'patrimonio', name: 'Patrimônio', url: '/patrimonio/', group: 'patrimonio' },
  { key: 'chamados', name: 'Chamados', url: '/chamados/', group: 'chamados' },
  { key: 'wiki', name: 'Wiki', url: '/wiki/', group: 'wiki' },
  { key: 'admin', name: 'Administração', url: '/auth/admin', group: 'intranet-admin' },
]

export function groupsFor(
  user: { setorKey: string; papel: Papel; isAdmin: boolean },
  setorKeys: string[],
): string[] {
  const groups = new Set(['wiki', `wiki-${user.setorKey}`, 'chamados'])
  if (user.papel === 'editor') groups.add(`wiki-${user.setorKey}-editar`)
  if (user.setorKey === 'ti') {
    groups.add('patrimonio')
    groups.add('chamados-atender')
    for (const key of setorKeys) groups.add(`wiki-${key}`)
    if (user.papel === 'editor') groups.add('wiki-geral-editar')
  }
  if (user.isAdmin) groups.add('intranet-admin')
  return [...groups].sort()
}

export function appsFor(groups: string[]): AppLink[] {
  return APPS.filter((app) => groups.includes(app.group)).map(({ group: _group, ...app }) => app)
}
