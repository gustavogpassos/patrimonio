import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toRoute } from '../base-path'
import { useToast } from '../components/Toast'
import { api, ApiError, type AdminSpace, type DirUser, type SpaceMember } from '../lib/api'
import { SPACE_COLORS, spaceBg } from '../lib/format'
import { MISSING_TEXT } from './coverRedirect'
import { availableUsers, groupsForKey, validateNewKey } from './spacesLogic'

const input = 'w-full rounded border border-stone-300 px-2 py-1'
const COLOR_NAMES: Record<string, string> = {
  '#1d4ed8': 'Azul',
  '#0f766e': 'Verde-azulado',
  '#b45309': 'Âmbar',
  '#be123c': 'Rosa',
  '#6d28d9': 'Violeta',
  '#3f6212': 'Verde-oliva',
  '#0e7490': 'Ciano',
  '#44403c': 'Cinza',
}
const btn = 'rounded border border-stone-300 px-3 py-1 text-sm hover:bg-stone-100'

function ColorPicker({ name, value, onChange }: { name: string; value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex gap-2" role="radiogroup" aria-label="Cor">
      {SPACE_COLORS.map((c) => (
        <label key={c} className="cursor-pointer">
          <input type="radio" name={name} value={c} aria-label={COLOR_NAMES[c]} checked={value === c} onChange={() => onChange(c)} className="peer sr-only" />
          <span className={`block h-6 w-6 rounded peer-checked:ring-2 peer-checked:ring-stone-900 peer-checked:ring-offset-2 peer-focus-visible:ring-2 ${spaceBg(c)}`} />
        </label>
      ))}
    </div>
  )
}

function Groups({ readGroup, editGroup }: { readGroup: string; editGroup: string }) {
  return (
    <p className="text-sm text-stone-600">
      Leitura: <code>{readGroup}</code> · Edição: <code>{editGroup}</code>
    </p>
  )
}

function CreateForm({ onCreated }: { onCreated: () => void }) {
  const toast = useToast()
  const [key, setKey] = useState('')
  const [name, setName] = useState('')
  const [color, setColor] = useState(SPACE_COLORS[0]!)
  const [description, setDescription] = useState('')
  const [error, setError] = useState<string | null>(null)
  const groups = groupsForKey(key)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const invalid = validateNewKey(key)
    setError(invalid)
    if (invalid) return
    api
      .createSpace({ key, name, color, description })
      .then(() => {
        setKey('')
        setName('')
        setDescription('')
        onCreated()
      })
      .catch(toast.showError)
  }

  return (
    <form onSubmit={submit} className="mb-8 max-w-xl space-y-3 rounded border border-stone-200 p-4">
      <h2 className="font-semibold">Novo espaço</h2>
      <label className="block text-sm">
        Chave
        <input className={input} value={key} onChange={(e) => setKey(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <Groups {...groups} />
      <label className="block text-sm">
        Nome
        <input className={input} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <ColorPicker name="new-color" value={color} onChange={setColor} />
      <label className="block text-sm">
        Descrição
        <textarea className={input} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <button type="submit" className={btn}>Criar espaço</button>
    </form>
  )
}

function Members({ spaceId }: { spaceId: string }) {
  const toast = useToast()
  const [members, setMembers] = useState<SpaceMember[] | null>(null)
  const [users, setUsers] = useState<DirUser[]>([])
  const [pick, setPick] = useState('')

  const load = useCallback(
    () =>
      Promise.all([api.members(spaceId), api.adminUsers()])
        .then(([m, u]) => {
          setMembers(m)
          setUsers(u)
        })
        .catch(toast.showError),
    [spaceId, toast.showError],
  )
  useEffect(() => {
    void load()
  }, [load])

  const run = (p: Promise<unknown>) => p.then(load).catch(toast.showError)
  if (!members) return null
  const options = availableUsers(users, members)

  return (
    <div className="mt-4 max-w-xl space-y-2 border-t border-stone-200 pt-3">
      <h3 className="text-sm font-semibold">Membros</h3>
      <ul className="space-y-1">
        {members.map((m) => (
          <li key={m.userId} className="flex items-center gap-3 text-sm">
            <span className="flex-1">{m.name}{m.login && <span className="text-stone-500"> ({m.login})</span>}</span>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={m.canEdit} onChange={(e) => void run(api.setMember(spaceId, m.userId, e.target.checked))} />
              Pode editar
            </label>
            <button type="button" className={btn} onClick={() => void run(api.removeMember(spaceId, m.userId))}>Remover</button>
          </li>
        ))}
        {members.length === 0 && <li className="text-sm text-stone-600">Nenhum membro.</li>}
      </ul>
      <div className="flex gap-2">
        <select className={input} aria-label="Pessoa" value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Escolha uma pessoa</option>
          {options.map((u) => (
            <option key={u.id} value={u.id}>{u.name} ({u.login})</option>
          ))}
        </select>
        <button
          type="button"
          className={btn}
          disabled={!pick}
          onClick={() => {
            void run(api.setMember(spaceId, pick, false))
            setPick('')
          }}
        >
          Adicionar
        </button>
      </div>
    </div>
  )
}

function Row({ space, focused, onSaved }: { space: AdminSpace; focused: boolean; onSaved: () => void }) {
  const toast = useToast()
  const ref = useRef<HTMLLIElement>(null)
  const [name, setName] = useState(space.name)
  const [color, setColor] = useState(space.color)
  const [description, setDescription] = useState(space.description)
  const home = space.key === 'home'

  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'center' })
  }, [focused])

  const save = (e: React.FormEvent) => {
    e.preventDefault()
    api
      .updateSpace(space.id, home ? { color, description } : { name, color, description })
      .then(onSaved)
      .catch(toast.showError)
  }

  return (
    <li ref={ref} className={`rounded border p-4 ${focused ? 'border-stone-900' : 'border-stone-200'}`}>
      <form onSubmit={save} className="max-w-xl space-y-3">
        <p className="font-medium">
          <code>{space.key}</code>
          {home && ` · ${space.name}`}
        </p>
        {!home && (
          <label className="block text-sm">
            Nome
            <input className={input} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        <ColorPicker name={`color-${space.id}`} value={color} onChange={setColor} />
        <label className="block text-sm">
          Descrição
          <textarea className={input} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <Groups readGroup={space.readGroup} editGroup={space.editGroup} />
        <button type="submit" className={btn}>Salvar</button>
      </form>
      {!home && <Members spaceId={space.id} />}
    </li>
  )
}

export function SpacesAdmin({ reloadSpaces }: { reloadSpaces: () => Promise<void> }) {
  const navigate = useNavigate()
  const toast = useToast()
  const [query] = useSearchParams()
  const [list, setList] = useState<AdminSpace[] | null>(null)

  const load = useCallback(
    () =>
      api
        .adminSpaces()
        .then(setList)
        .catch((err) => {
          if (err instanceof ApiError && err.status === 404) {
            toast.show(MISSING_TEXT)
            navigate(toRoute('/wiki/home'), { replace: true })
          } else toast.showError(err)
        }),
    [navigate, toast.show, toast.showError],
  )
  useEffect(() => {
    void load()
  }, [load])

  const changed = () => Promise.all([load(), reloadSpaces()]).catch(toast.showError)

  if (!list) return null
  const focus = query.get('espaco')
  return (
    <section>
      <h1 className="mb-4 text-2xl font-semibold">Espaços</h1>
      <CreateForm onCreated={changed} />
      <ul className="space-y-3">
        {list.map((s) => (
          // key includes the saved values so the row form resets to what the server stored
          <Row key={`${s.id}${s.name}${s.color}${s.description}`} space={s} focused={s.key === focus} onSaved={changed} />
        ))}
      </ul>
    </section>
  )
}
