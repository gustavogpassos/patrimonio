export const BASE_PATH = '/wiki'

// "/wiki/a/b" -> "/a/b" (router paths are relative to the basename).
export const toRoute = (path: string) => (path.startsWith(BASE_PATH) ? path.slice(BASE_PATH.length) || '/' : path)
