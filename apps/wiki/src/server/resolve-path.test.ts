import { expect, test } from "bun:test";
import { resolvePath, type Lookup } from "./resolve-path";

// Espaços e nós em memória: nós indexados pelo caminho de slugs completo.
function fakeLookup(spaces: string[], nodes: Record<string, { kind: "page" | "folder"; id: string }>): Lookup {
  return {
    async space(key) {
      return spaces.includes(key) ? { key } : null;
    },
    async child(key, parentSlugPath, slug) {
      return nodes[[key, ...parentSlugPath, slug].join("/")] ?? null;
    },
  };
}

const nodes = {
  "almoxarifado/procedimentos": { kind: "folder", id: "f1" },
  "almoxarifado/procedimentos/receber": { kind: "page", id: "p1" },
} as const;

test("caminho só com chave de espaço legível", async () => {
  const lookup = fakeLookup(["home", "almoxarifado"], {});
  expect(await resolvePath("almoxarifado", ["wiki-almoxarifado"], lookup)).toEqual({ kind: "space", spaceKey: "almoxarifado" });
  expect(await resolvePath("home", ["wiki"], lookup)).toEqual({ kind: "space", spaceKey: "home" });
});

test("espaço ilegível ou inexistente responde missing para home", async () => {
  const lookup = fakeLookup(["financeiro"], {});
  expect(await resolvePath("financeiro/fechamento", ["wiki"], lookup)).toEqual({ kind: "missing", redirect: "/wiki/home" });
  expect(await resolvePath("inexistente/x", ["wiki"], lookup)).toEqual({ kind: "missing", redirect: "/wiki/home" });
});

test("root lê espaço que o ator não lê", async () => {
  const lookup = fakeLookup(["financeiro"], {});
  expect(await resolvePath("financeiro", ["wiki-geral-editar"], lookup)).toEqual({ kind: "space", spaceKey: "financeiro" });
});

test("filho inexistente em espaço legível responde missing para o espaço", async () => {
  const lookup = fakeLookup(["home", "almoxarifado"], nodes);
  expect(await resolvePath("almoxarifado/nada", ["wiki-almoxarifado"], lookup)).toEqual({
    kind: "missing",
    redirect: "/wiki/almoxarifado",
  });
  expect(await resolvePath("home/sumida", ["wiki"], lookup)).toEqual({ kind: "missing", redirect: "/wiki/home" });
});

test("nó final pasta ou página", async () => {
  const lookup = fakeLookup(["almoxarifado"], nodes);
  const groups = ["wiki-almoxarifado"];
  expect(await resolvePath("almoxarifado/procedimentos", groups, lookup)).toEqual({
    kind: "folder",
    spaceKey: "almoxarifado",
    folderId: "f1",
  });
  expect(await resolvePath("almoxarifado/procedimentos/receber", groups, lookup)).toEqual({
    kind: "page",
    pageId: "p1",
  });
});

test("segmento depois de página responde missing para o espaço", async () => {
  const lookup = fakeLookup(["almoxarifado"], nodes);
  expect(await resolvePath("almoxarifado/procedimentos/receber/extra", ["wiki-almoxarifado"], lookup)).toEqual({
    kind: "missing",
    redirect: "/wiki/almoxarifado",
  });
});

test("caminho malformado responde missing para home mesmo com espaço legível", async () => {
  const lookup = fakeLookup(["almoxarifado"], nodes);
  const groups = ["wiki-almoxarifado"];
  for (const path of ["", "almoxarifado/", "almoxarifado//x", "almoxarifado/..", "almoxarifado/%2e%2e/x", "almoxarifado/%2E/x", "almoxarifado\\x", "almoxarifado/x\0"]) {
    expect(await resolvePath(path, groups, lookup)).toEqual({ kind: "missing", redirect: "/wiki/home" });
  }
});
