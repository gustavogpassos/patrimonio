import { expect, test } from "bun:test";
import { canEdit, canManageSpaces, canRead } from "./access";

test("Home é lida por quem tem wiki e editada só pelo root", () => {
  expect(canRead(["wiki"], "home")).toBe(true);
  expect(canRead(["wiki-home"], "home")).toBe(false);
  expect(canEdit(["wiki"], "home")).toBe(false);
  expect(canEdit(["wiki-geral-editar"], "home")).toBe(true);
});

test("leitura exige o grupo wiki-{chave}", () => {
  expect(canRead(["wiki-geral"], "financeiro")).toBe(false);
  expect(canRead(["wiki-financeiro-editar"], "financeiro")).toBe(false);
  expect(canRead(["wiki-financeiro"], "financeiro")).toBe(true);
});

test("edição exige grupo de edição e leitura correspondentes", () => {
  expect(canEdit(["wiki-financeiro-editar"], "financeiro")).toBe(false);
  expect(canEdit(["wiki-financeiro", "wiki-financeiro-editar"], "financeiro")).toBe(true);
});

test("root lê, edita e gerencia todos os espaços", () => {
  expect(canRead(["wiki-geral-editar"], "financeiro")).toBe(true);
  expect(canEdit(["wiki-geral-editar"], "financeiro")).toBe(true);
  expect(canManageSpaces(["wiki-geral-editar"])).toBe(true);
  expect(canManageSpaces(["wiki"])).toBe(false);
});
