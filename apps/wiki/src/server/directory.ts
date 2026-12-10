export type DirectoryUser = { id: string; login: string; name: string; active: boolean }

// Throws on network error, timeout or non-2xx; callers map that to 502 `diretorio-indisponivel`.
export async function fetchDirectory(authUrl: string, fetchFn: typeof fetch = fetch): Promise<DirectoryUser[]> {
  const res = await fetchFn(`${authUrl}/auth/api/interno/diretorio`, { signal: AbortSignal.timeout(3000) })
  if (!res.ok) throw new Error(`diretorio ${res.status}`)
  return (await res.json()) as DirectoryUser[]
}
