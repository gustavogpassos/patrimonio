export type Me = { id: string; login: string; name: string; admin: boolean; apps: { key: string; name: string; url: string }[] }
export type AdminUser = {
  id: string
  login: string
  name: string
  setorKey: string
  papel: string
  isAdmin: boolean
  active: boolean
  mustChangePassword: boolean
}
export type Setor = { key: string; name: string; users: number }

// `code` is the API error code; undefined for network failures.
export class ApiError extends Error {
  code: string | undefined
  status: number
  constructor(status: number, code?: string) {
    super(code ?? 'erro')
    this.status = status
    this.code = code
  }
}

const GENERIC = 'Não foi possível concluir a operação.'
const MESSAGES: Record<string, string> = {
  'credenciais-invalidas': 'Login ou senha incorretos.',
  bloqueado: 'Muitas tentativas. Tente de novo em 15 minutos.',
  'senha-curta': 'A senha deve ter pelo menos 8 caracteres.',
  'senha-longa': 'A senha deve ter no máximo 256 caracteres.',
  'senha-igual': 'A nova senha deve ser diferente da atual.',
  'senha-atual-incorreta': 'A senha atual está incorreta.',
  'login-invalido': 'Login inválido. Use de 2 a 40 caracteres: letras minúsculas, números, ponto, hífen ou sublinhado.',
  'login-em-uso': 'Já existe um usuário com esse login.',
  'setor-invalido': 'Setor inválido.',
  'papel-invalido': 'Papel inválido.',
  'nome-invalido': 'Informe um nome de até 80 caracteres.',
  'nao-pode-si-mesmo': 'Você não pode desativar a si mesmo nem remover o seu acesso de administrador.',
  'chave-invalida': 'Chave inválida. Use letras minúsculas, números e hífen, começando por uma letra (2 a 31 caracteres).',
  'chave-em-uso': 'Já existe um setor com essa chave.',
  'setor-em-uso': 'O setor ainda tem usuários e não pode ser excluído.',
  'setor-protegido': 'Este setor não pode ser excluído.',
  'nao-encontrado': 'Registro não encontrado.',
  proibido: 'Acesso restrito.',
  'nao-autenticado': 'Sessão expirada. Entre novamente.',
}

export const messageFor = (e: unknown): string => (e instanceof ApiError && e.code && MESSAGES[e.code]) || GENERIC

// Same rule as the server: only same-origin paths.
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || /[\\\u0000-\u001f]/.test(raw)) return '/'
  return raw
}

export const goToLogin = () => location.replace(`/auth/entrar?next=${encodeURIComponent(location.pathname + location.search)}`)

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/auth/api${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0)
  }
  if (!res.ok) {
    const b = (await res.json().catch(() => null)) as { error?: string } | null
    throw new ApiError(res.status, b?.error)
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T)
}

export type UserInput = { name: string; setorKey: string; papel: string; isAdmin: boolean }

export const api = {
  me: () => request<Me>('GET', '/eu'),
  entrar: (login: string, senha: string, next: string) => request<{ next: string }>('POST', '/entrar', { login, senha, next }),
  trocarSenha: (atual: string, nova: string) => request<void>('POST', '/trocar-senha', { atual, nova }),
  users: () => request<AdminUser[]>('GET', '/admin/usuarios'),
  createUser: (u: UserInput & { login: string; senha: string }) => request<AdminUser>('POST', '/admin/usuarios', u),
  updateUser: (id: string, patch: Partial<UserInput & { active: boolean }>) => request<AdminUser>('PATCH', `/admin/usuarios/${id}`, patch),
  resetPassword: (id: string, senha: string) => request<void>('POST', `/admin/usuarios/${id}/senha`, { senha }),
  setores: () => request<Setor[]>('GET', '/admin/setores'),
  createSetor: (key: string, name: string) => request<Setor>('POST', '/admin/setores', { key, name }),
  renameSetor: (key: string, name: string) => request<Setor>('PATCH', `/admin/setores/${key}`, { name }),
  deleteSetor: (key: string) => request<void>('DELETE', `/admin/setores/${key}`),
}
