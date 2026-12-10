export type ErrorCode =
  | 'nao-autenticado'
  | 'proibido'
  | 'nao-encontrado'
  | 'titulo-vazio'
  | 'nome-repetido'
  | 'tipo-invalido'
  | 'chave-invalida'
  | 'chave-repetida'
  | 'arquivo-grande'
  | 'arquivo-invalido'
  | 'limite-arquivos'
  | 'pasta-com-conteudo'
  | 'pasta-nao-move'
  | 'corpo-grande'
  | 'home-sem-membros'
  | 'usuario-invalido'
  | 'diretorio-indisponivel'

// Throw from any handler; the router turns it into `{ error: code }` with this status.
export class HttpError extends Error {
  code: ErrorCode
  status: number
  constructor(code: ErrorCode, status: number) {
    super(code)
    this.code = code
    this.status = status
  }
}

export const json = (data: unknown, status = 200) => Response.json(data, { status })
export const fail = (code: ErrorCode, status: number) => json({ error: code }, status)
export const notFound = () => fail('nao-encontrado', 404)
export const badRequest = (code: ErrorCode) => new HttpError(code, 400)

// Parse a body text already read (so handlers can read it before taking a row lock).
export function parseJsonObject(text: string, code: ErrorCode): Record<string, unknown> {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw badRequest(code)
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw badRequest(code)
  return body as Record<string, unknown>
}

export async function readJsonObject(req: Request, code: ErrorCode): Promise<Record<string, unknown>> {
  return parseJsonObject(await req.text(), code)
}
