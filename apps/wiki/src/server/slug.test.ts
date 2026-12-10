import { expect, test } from "bun:test";
import { SlugError, isValidSpaceKey, slugify } from "./slug";

test("slug remove acento e normaliza caixa e espaços", () => {
  expect(slugify("Ação")).toBe("acao");
  expect(slugify("Ação")).toBe(slugify("acao"));
  expect(slugify("  Receber material ")).toBe("receber-material");
  expect(slugify("Preço: 10%")).toBe("preco-10");
});

test("título sem letra ou número lança titulo-vazio", () => {
  let caught: unknown;
  try {
    slugify("!!!");
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(SlugError);
  expect((caught as SlugError).code).toBe("titulo-vazio");
});

test("chave de espaço válida", () => {
  expect(isValidSpaceKey("compras")).toBe(true);
  expect(isValidSpaceKey("rh-2")).toBe(true);
  expect(isValidSpaceKey("a".repeat(40))).toBe(true);
});

test("chave de espaço inválida", () => {
  for (const key of ["home", "geral", "wiki", "api", "espacos", "assets", "compras-editar", "Compras", "../x", "", "a".repeat(41)]) {
    expect(isValidSpaceKey(key)).toBe(false);
  }
});
