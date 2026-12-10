export class SlugError extends Error {
  readonly code = "titulo-vazio";
}

const RESERVED_SPACE_KEYS = new Set(["home", "geral", "wiki", "api", "espacos", "assets"]);

export function slugify(title: string): string {
  const slug = title
    .trim()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug === "") throw new SlugError("titulo-vazio");
  return slug;
}

export function isValidSpaceKey(key: string): boolean {
  if (key.length < 1 || key.length > 40) return false;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(key)) return false;
  if (RESERVED_SPACE_KEYS.has(key)) return false;
  return !key.endsWith("-editar");
}
