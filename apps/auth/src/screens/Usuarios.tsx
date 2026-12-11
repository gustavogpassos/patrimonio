import { useCallback, useEffect, useState } from 'react'
import { api, messageFor, type AdminUser, type Setor } from '../lib/api'
import { btn, btnPrimary, ErrorText, Field, input, Modal } from '../lib/ui'

type Form = { login: string; senha: string; name: string; setorKey: string; papel: string; isAdmin: boolean }

// `user` null = create. Calls onDone after a successful save.
function UserDialog({ user, setores, onClose, onDone }: { user: AdminUser | null; setores: Setor[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<Form>({
    login: user?.login ?? '',
    senha: '',
    name: user?.name ?? '',
    setorKey: user?.setorKey ?? setores[0]?.key ?? '',
    papel: user?.papel ?? 'leitor',
    isAdmin: user?.isAdmin ?? false,
  })
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<Form>) => setF((p) => ({ ...p, ...patch }))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const { name, setorKey, papel, isAdmin } = f
      await (user ? api.updateUser(user.id, { name, setorKey, papel, isAdmin }) : api.createUser(f))
      onDone()
    } catch (err) {
      setError(messageFor(err))
    }
  }

  return (
    <Modal title={user ? 'Editar usuário' : 'Novo usuário'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {!user && (
          <>
            <Field label="Login">
              <input className={input} value={f.login} onChange={(e) => set({ login: e.target.value })} autoFocus required />
            </Field>
            <Field label="Senha temporária">
              <input className={input} type="password" value={f.senha} onChange={(e) => set({ senha: e.target.value })} autoComplete="new-password" required />
            </Field>
          </>
        )}
        <Field label="Nome">
          <input className={input} value={f.name} onChange={(e) => set({ name: e.target.value })} required />
        </Field>
        <Field label="Setor">
          <select className={input} value={f.setorKey} onChange={(e) => set({ setorKey: e.target.value })}>
            {setores.map((s) => (
              <option key={s.key} value={s.key}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Papel">
          <select className={input} value={f.papel} onChange={(e) => set({ papel: e.target.value })}>
            <option value="leitor">Leitor</option>
            <option value="editor">Editor</option>
          </select>
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.isAdmin} onChange={(e) => set({ isAdmin: e.target.checked })} />
          Administrador
        </label>
        <ErrorText text={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className={btn} onClick={onClose}>
            Cancelar
          </button>
          <button className={btnPrimary}>Salvar</button>
        </div>
      </form>
    </Modal>
  )
}

function ResetDialog({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const [senha, setSenha] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await api.resetPassword(user.id, senha)
      onClose()
    } catch (err) {
      setError(messageFor(err))
    }
  }

  return (
    <Modal title={`Redefinir senha de ${user.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Nova senha temporária">
          <input className={input} type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" autoFocus required />
        </Field>
        <p className="text-sm text-stone-600">O usuário precisará trocar a senha no próximo acesso e será desconectado.</p>
        <ErrorText text={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className={btn} onClick={onClose}>
            Cancelar
          </button>
          <button className={btnPrimary}>Redefinir senha</button>
        </div>
      </form>
    </Modal>
  )
}

export default function Usuarios() {
  const [users, setUsers] = useState<AdminUser[] | null>(null)
  const [setores, setSetores] = useState<Setor[]>([])
  const [error, setError] = useState<string | null>(null)
  const [dialog, setDialog] = useState<{ kind: 'edit'; user: AdminUser | null } | { kind: 'reset'; user: AdminUser } | null>(null)

  const load = useCallback(
    () =>
      Promise.all([api.users(), api.setores()])
        .then(([u, s]) => {
          setUsers(u)
          setSetores(s)
          // The sidebar's "Novo usuário" (or Alt+N) arrives as ?novo=1.
          if (new URLSearchParams(location.search).get('novo') === '1') {
            history.replaceState(null, '', location.pathname)
            if (s.length > 0) setDialog({ kind: 'edit', user: null })
          }
        })
        .catch((e) => setError(messageFor(e))),
    [],
  )
  useEffect(() => {
    void load()
  }, [load])

  const setorName = (key: string) => setores.find((s) => s.key === key)?.name ?? key
  const toggleActive = async (u: AdminUser) => {
    setError(null)
    try {
      await api.updateUser(u.id, { active: !u.active })
      await load()
    } catch (e) {
      setError(messageFor(e))
    }
  }
  const close = () => setDialog(null)

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button className={btnPrimary} onClick={() => setDialog({ kind: 'edit', user: null })} disabled={setores.length === 0}>
          Novo usuário
        </button>
      </div>
      <ErrorText text={error} />
      <table className="w-full text-left text-sm">
        <thead className="border-b border-stone-200 text-stone-600">
          <tr>
            <th className="py-2">Nome</th>
            <th>Login</th>
            <th>Setor</th>
            <th>Papel</th>
            <th>Situação</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {users?.map((u) => (
            <tr key={u.id} className="border-b border-stone-100">
              <td className="py-2">
                {u.name}
                {u.isAdmin && <span className="ml-2 rounded bg-stone-200 px-1.5 py-0.5 text-xs">admin</span>}
              </td>
              <td>{u.login}</td>
              <td>{setorName(u.setorKey)}</td>
              <td>{u.papel === 'editor' ? 'Editor' : 'Leitor'}</td>
              <td>{u.active ? 'Ativo' : 'Inativo'}</td>
              <td className="space-x-2 text-right">
                <button className={btn} onClick={() => setDialog({ kind: 'edit', user: u })}>
                  Editar
                </button>
                <button className={btn} onClick={() => setDialog({ kind: 'reset', user: u })}>
                  Redefinir senha
                </button>
                <button className={btn} onClick={() => void toggleActive(u)}>
                  {u.active ? 'Desativar' : 'Reativar'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {dialog?.kind === 'edit' && (
        <UserDialog
          user={dialog.user}
          setores={setores}
          onClose={close}
          onDone={() => {
            close()
            void load()
          }}
        />
      )}
      {dialog?.kind === 'reset' && <ResetDialog user={dialog.user} onClose={close} />}
    </div>
  )
}
