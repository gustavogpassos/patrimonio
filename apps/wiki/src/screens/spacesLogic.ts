import { isValidSpaceKey } from '../server/slug'

export const INVALID_KEY_TEXT = 'Chave inválida.'

export const groupsForKey = (key: string) => ({ readGroup: `wiki-${key}`, editGroup: `wiki-${key}-editar` })

// Client-side gate: an invalid key never reaches the API.
export const validateNewKey = (key: string) => (isValidSpaceKey(key) ? null : INVALID_KEY_TEXT)
