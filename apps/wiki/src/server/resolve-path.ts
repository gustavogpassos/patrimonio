import { canRead } from "./access";

export interface Lookup {
  space(key: string): Promise<{ key: string } | null>;
  child(key: string, parentSlugPath: string[], slug: string): Promise<{ kind: "page" | "folder"; id: string } | null>;
}

export type ResolveResult =
  | { kind: "page"; pageId: string }
  | { kind: "folder"; spaceKey: string; folderId: string }
  | { kind: "space"; spaceKey: string }
  | { kind: "missing"; redirect: string };

const MISSING_HOME: ResolveResult = { kind: "missing", redirect: "/wiki/home" };

function isRejectedPath(path: string): boolean {
  if (path.includes("\\") || path.includes("\0") || /%2e/i.test(path)) return true;
  return path.split("/").some((segment) => segment === "" || segment === "..");
}

export async function resolvePath(path: string, groups: string[], lookup: Lookup): Promise<ResolveResult> {
  if (isRejectedPath(path)) return MISSING_HOME;

  const [key, ...rest] = path.split("/");
  const space = await lookup.space(key);
  if (!space || !canRead(groups, space.key)) return MISSING_HOME;
  if (rest.length === 0) return { kind: "space", spaceKey: space.key };

  const missingInSpace: ResolveResult = { kind: "missing", redirect: `/wiki/${space.key}` };
  const parentSlugPath: string[] = [];
  for (const [index, slug] of rest.entries()) {
    const node = await lookup.child(space.key, parentSlugPath, slug);
    if (!node) return missingInSpace;
    const isLast = index === rest.length - 1;
    if (node.kind === "page") return isLast ? { kind: "page", pageId: node.id } : missingInSpace;
    if (isLast) return { kind: "folder", spaceKey: space.key, folderId: node.id };
    parentSlugPath.push(slug);
  }
  return missingInSpace;
}
