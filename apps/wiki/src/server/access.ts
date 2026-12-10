const ROOT = "wiki-geral-editar";

export function isRoot(groups: string[]): boolean {
  return groups.includes(ROOT);
}

export function canRead(groups: string[], key: string): boolean {
  if (isRoot(groups)) return true;
  if (key === "home") return groups.includes("wiki");
  return groups.includes(`wiki-${key}`);
}

export function canEdit(groups: string[], key: string): boolean {
  if (isRoot(groups)) return true;
  if (key === "home") return false;
  return groups.includes(`wiki-${key}-editar`) && canRead(groups, key);
}

export function canManageSpaces(groups: string[]): boolean {
  return isRoot(groups);
}
